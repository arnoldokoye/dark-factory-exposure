// The starting policy: spec section 14 with the changes of stage 2 (shared slots, yanks, freezes)
// and of stage 3 (an upgrade must keep requirements, and what no single upgrade closes may be
// closed by a set). Stage 4 leaves accepted exposures off the list.
import { packageKey } from '../versions.js';
import { Paid, buildCatalog, covers, oldestCloser, upgradeTo } from './catalog.js';
import { byText, isAccepted, isOpen, weightOn } from './common.js';
import { INCONCLUSIVE, Site, WORK, allowWork } from './site.js';

/** The exposures some release might close: by weight, then deployment, then advisory. */
function rankedExposures(input, catalog) {
  const { day, deployments, advisories, exposures } = input;
  const facts = new Map();         // advisory id -> what every deployment asks of it
  [...advisories.keys()].sort(byText).forEach((id, order) => {
    const advisory = advisories.get(id);
    const entry = catalog.packages.get(packageKey(advisory.ecosystem, advisory.package));
    facts.set(id, { advisory, order, entry, spans: catalog.spans.get(id), closers: new Map() });
  });
  const ranked = [];
  [...exposures.keys()].sort(byText).forEach((deploymentId, deploymentOrder) => {
    const deployment = deployments.get(deploymentId);
    if (!isOpen(input, deployment, day)) return;
    const site = new Site(catalog, deployment);
    site.exposures = [];
    for (const [advisoryId, exposure] of exposures.get(deploymentId)) {
      if (isAccepted(exposure, day)) continue;
      const { advisory, order, entry, spans, closers } = facts.get(advisoryId);
      const pack = site.packs.get(entry);
      if (!closers.has(pack.from)) closers.set(pack.from, oldestCloser(entry.nextOffered, pack.from, spans));
      if (closers.get(pack.from) < 0) continue;
      ranked.push({
        site, pack, spans, deploymentOrder, order, alone: closers.get(pack.from),
        weight: weightOn(day, deployment.criticality, advisory, exposure.fix_by),
      });
    }
  });
  ranked.sort((a, b) => b.weight - a.weight
    || a.deploymentOrder - b.deploymentOrder || a.order - b.order);
  ranked.forEach((exposure, rank) => {
    exposure.rank = rank;
    exposure.site.exposures.push(exposure);
  });
  return ranked;
}

/** The oldest version that closes the exposure on its own within the slots, or -1. */
function closerFor({ site, pack, spans, alone }, paid, slots) {
  const next = site.singles(pack);
  const to = next === pack.entry.nextOffered ? alone : oldestCloser(next, pack.from, spans);
  if (to < 0 || paid.count + paid.cost(pack.entry, to) <= slots) return to;
  // no slot is left: only a version that already has one can take this upgrade
  if (!paid.targets.has(pack.entry)) return -1;
  const free = paid.of(pack.entry).filter((at) => site.allows(pack, at) && !covers(spans, at));
  return free.length ? Math.min(...free) : -1;
}

export function planStart(input, catalog = buildCatalog(input)) {
  const { slots } = input;
  allowWork(catalog, WORK.fill);
  const ranked = rankedExposures(input, catalog);
  const paid = new Paid();
  const upgrades = [];
  const add = (site, pack, to) => {
    site.move(pack, to);
    paid.add(pack.entry, to);
    upgrades.push(upgradeTo(pack.entry, site.deployment.deployment_id, to));
  };

  /** Walks `list` until a walk adds nothing. What found no upgrade finds one later only when
   *  something moved on its deployment, so the next walk needs those deployments alone. */
  const walk = (list) => {
    let exposures = list;
    while (exposures.length) {
      const changed = new Set();
      for (const exposure of exposures) {
        if (exposure.pack.moved) continue;
        const to = closerFor(exposure, paid, slots);
        if (to < 0) continue;
        add(exposure.site, exposure.pack, to);
        changed.add(exposure.site);
      }
      exposures = [...changed].flatMap((site) => site.exposures).sort((a, b) => a.rank - b.rank);
    }
  };
  const setFor = ({ site, pack, spans }) => {
    if (pack.moved || pack.alone) return null;     // alone, the walk has tried all it can do
    if (oldestCloser(site.candidates(pack), pack.from, spans) < 0) return null;
    const set = site.smallestSet(pack, (at) => !covers(spans, at), slots - paid.count, paid);
    return set === INCONCLUSIVE ? null : set;    // index.js sees to rule 4 then
  };

  walk(ranked);
  for (let i = 0; i < ranked.length; i += 1) {
    let exposure = ranked[i];
    let set = setFor(exposure);
    while (set) {
      const { site } = exposure;
      for (const [moved, to] of set) add(site, moved, to);
      walk(site.exposures);
      // of the exposures passed over so far, only those of this deployment may have a set now
      set = null;
      for (exposure of site.exposures) {
        if (exposure.rank > i) break;
        set = setFor(exposure);
        if (set) break;
      }
    }
  }
  return upgrades;
}
