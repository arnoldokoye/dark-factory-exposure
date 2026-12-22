// The starting policy, as spec section 14 words it with the changes of stage 2: slots may be
// shared, yanked releases and frozen deployments are out, and the walk goes to the end of the list.
import { packageKey } from '../versions.js';
import { buildCatalog, covers, oldestCloser, positionOf, slotKey, upgradeTo } from './catalog.js';
import { byText, isOpen, weightOn } from './common.js';

/** The exposures some allowed upgrade closes: by weight, then deployment, then advisory. All
 *  exposures of one package on one deployment share one `pair` object. */
function rankedExposures(input, catalog) {
  const { day, deployments, advisories, exposures } = input;
  const facts = new Map();         // advisory id -> what every deployment asks of it
  [...advisories.keys()].sort(byText).forEach((id, order) => {
    const advisory = advisories.get(id);
    const key = packageKey(advisory.ecosystem, advisory.package);
    facts.set(id, {
      advisory, key, order, entry: catalog.packages.get(key), spans: catalog.spans.get(id), closers: new Map(),
    });
  });
  const ranked = [];
  [...exposures.keys()].sort(byText).forEach((deploymentId, deploymentOrder) => {
    const deployment = deployments.get(deploymentId);
    if (!isOpen(input, deployment, day)) return;
    const pairs = new Map();
    for (const [advisoryId, { fix_by: fixBy }] of exposures.get(deploymentId)) {
      const { advisory, key, order, entry, spans, closers } = facts.get(advisoryId);
      let pair = pairs.get(key);
      if (!pair) {
        pair = { deploymentId, entry, from: positionOf(entry, deployment.packages.get(key)) };
        pairs.set(key, pair);
      }
      if (!closers.has(pair.from)) closers.set(pair.from, oldestCloser(entry, pair.from, spans));
      const to = closers.get(pair.from);
      if (to < 0) continue;
      ranked.push({
        pair, to, spans, deploymentOrder, order,
        weight: weightOn(day, deployment.criticality, advisory, fixBy),
      });
    }
  });
  return ranked.sort((a, b) => b.weight - a.weight
    || a.deploymentOrder - b.deploymentOrder || a.order - b.order);
}

export function planStart(input, catalog = buildCatalog(input)) {
  const { slots } = input;
  const ranked = rankedExposures(input, catalog);

  const upgrades = [];
  const taken = new Set();         // pairs of a deployment and a package with an upgrade
  const paid = new Set();          // slots in use
  const paidTargets = new Map();   // entry -> positions whose shared slot is in use
  for (const { pair, to: oldest, spans } of ranked) {
    if (taken.has(pair)) continue;
    const { deploymentId, entry, from } = pair;
    let to = oldest;
    if (paid.size >= slots && !paid.has(slotKey(entry, deploymentId, to))) {
      // no slot is left: only a version that already has one can take this upgrade
      to = Math.min(...(paidTargets.get(entry) ?? []).filter((at) => at > from && !covers(spans, at)));
      if (to === Infinity) continue;
    }
    taken.add(pair);
    const slot = slotKey(entry, deploymentId, to);
    if (!paid.has(slot)) {
      paid.add(slot);
      if (entry.shared) paidTargets.set(entry, [...(paidTargets.get(entry) ?? []), to]);
    }
    upgrades.push(upgradeTo(entry, deploymentId, to));
  }
  return upgrades;
}
