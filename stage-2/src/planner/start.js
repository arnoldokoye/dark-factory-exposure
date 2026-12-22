// The starting policy, as spec section 14 words it with the changes of stage 2: slots may be
// shared, yanked releases and frozen deployments are out, and the walk goes to the end of the list.
import { packageKey } from '../versions.js';
import { buildCatalog, covers, oldestCloser, positionOf, slotKey, upgradeTo } from './catalog.js';
import { byText, isOpen, pairKey, weightOn } from './common.js';

export function planStart(input, catalog = buildCatalog(input)) {
  const { day, slots, deployments, advisories, exposures } = input;
  const ranked = [];
  for (const [deploymentId, open] of exposures) {
    const deployment = deployments.get(deploymentId);
    if (!isOpen(input, deployment, day)) continue;
    for (const [advisoryId, exposure] of open) {
      const advisory = advisories.get(advisoryId);
      const key = packageKey(advisory.ecosystem, advisory.package);
      const entry = catalog.packages.get(key);
      const from = positionOf(entry, deployment.packages.get(key));
      const spans = catalog.spans.get(advisoryId);
      const to = oldestCloser(entry, from, spans);
      if (to < 0) continue;
      ranked.push({
        deploymentId, advisoryId, entry, from, to, spans,
        weight: weightOn(day, deployment.criticality, advisory, exposure.fix_by),
      });
    }
  }
  ranked.sort((a, b) => b.weight - a.weight
    || byText(a.deploymentId, b.deploymentId) || byText(a.advisoryId, b.advisoryId));

  const upgrades = [];
  const taken = new Set();         // deployment and package pairs with an upgrade
  const paid = new Set();          // slots in use
  const paidTargets = new Map();   // entry -> positions whose shared slot is in use
  for (const { deploymentId, entry, from, to: oldest, spans } of ranked) {
    const pair = pairKey(deploymentId, entry.key);
    if (taken.has(pair)) continue;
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
