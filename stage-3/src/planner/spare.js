// Rule 4 of spec section 1 asks nothing of a plan that uses all its slots. When it cannot be settled
// whether free slots could close an exposure, spending them on any lawful upgrades settles it.
import { packageKey } from '../versions.js';
import { Paid, covers, positionOf, upgradeTo } from './catalog.js';
import { isOpen } from './common.js';
import { INCONCLUSIVE, Site, WORK, allowWork } from './site.js';

/** `upgrades` with lawful ones added until no slot is free, or as many as can be found. Upgrades
 *  that open least come first. */
export function useAllSlots(input, upgrades, catalog) {
  const { day, slots, deployments, advisories } = input;
  allowWork(catalog, WORK.spare);
  const sites = new Map();
  for (const deployment of deployments.values()) {
    if (isOpen(input, deployment, day)) sites.set(deployment.deployment_id, new Site(catalog, deployment));
  }
  const all = [...upgrades];
  const paid = new Paid();
  for (const { deployment_id: id, ecosystem, package: name, version } of upgrades) {
    const entry = catalog.packages.get(packageKey(ecosystem, name));
    const to = positionOf(entry, version);
    sites.get(id).move(sites.get(id).packs.get(entry), to);
    paid.add(entry, to);
  }
  const take = (site, moves) => {
    for (const [pack, to] of moves) {
      site.move(pack, to);
      paid.add(pack.entry, to);
      all.push(upgradeTo(pack.entry, site.deployment.deployment_id, to));
    }
  };

  const covering = new Map();      // entry -> [spans, severity] of its advisories
  for (const [id, { ecosystem, package: name, severity }] of advisories) {
    const entry = catalog.packages.get(packageKey(ecosystem, name));
    if (!covering.has(entry)) covering.set(entry, []);
    covering.get(entry).push([catalog.spans.get(id), severity]);
  }
  const severities = new Map();    // entry -> position -> the severities that cover it, summed
  const severityAt = (entry, at) => {
    if (!severities.has(entry)) severities.set(entry, new Map());
    const known = severities.get(entry);
    if (!known.has(at)) {
      known.set(at, (covering.get(entry) ?? []).reduce((total, [spans, severity]) => total + (covers(spans, at) ? severity : 0), 0));
    }
    return known.get(at);
  };

  const takeSingles = () => {
    const found = [];
    for (const site of sites.values()) {
      for (const pack of site.packs.values()) {
        if (pack.moved) continue;
        const next = site.singles(pack);
        let best = null;
        for (let to = next[pack.from + 1]; to < pack.entry.versions.length; to = next[to + 1]) {
          const harm = severityAt(pack.entry, to) - severityAt(pack.entry, pack.from);
          if (paid.cost(pack.entry, to) && (!best || harm <= best.harm)) best = { site, pack, to, harm };
        }
        if (best) {
          best.harm *= site.deployment.criticality;
          found.push(best);
        }
      }
    }
    found.sort((a, b) => a.harm - b.harm);
    for (const { site, pack, to } of found) {
      if (paid.count >= slots) return;
      if (site.allows(pack, to)) take(site, [[pack, to]]);
    }
  };
  for (let before = -1; paid.count < slots && all.length > before;) {
    before = all.length;
    takeSingles();
    if (all.length > before) continue;
    for (const site of sites.values()) for (const pack of site.packs.values()) {
      if (paid.count >= slots) return all;
      const set = site.smallestSet(pack, () => true, slots - paid.count, paid, true);
      if (set && set !== INCONCLUSIVE) take(site, set);
    }
  }
  return all;
}
