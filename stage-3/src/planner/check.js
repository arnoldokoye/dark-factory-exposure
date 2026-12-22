// Rules 3 and 4 of spec section 1 with the slots, yanks and freezes of stage 2, checked on a
// finished plan.
import { packageKey } from '../versions.js';
import { buildCatalog, isOffered, oldestCloser, positionOf, slotKey } from './catalog.js';
import { isOpen, pairKey } from './common.js';

/** Why `upgrades` is not a lawful plan for `input`, or null when it is. */
export function planProblem(input, upgrades, catalog = buildCatalog(input)) {
  const { day, slots, deployments, advisories, exposures } = input;
  const taken = new Set();
  const paid = new Set();
  for (const upgrade of upgrades) {
    const key = packageKey(upgrade.ecosystem, upgrade.package);
    const pair = pairKey(upgrade.deployment_id, key);
    const deployment = deployments.get(upgrade.deployment_id);
    const running = deployment?.packages.get(key);
    if (running === undefined) return `${pair} is not running`;
    if (!isOpen(input, deployment, day)) return `${pair} is outside its windows or frozen`;
    if (taken.has(pair)) return `${pair} is upgraded twice`;
    const entry = catalog.packages.get(key);
    const to = positionOf(entry, upgrade.version);
    if (to === undefined) return `${pair} to an unreleased version`;
    if (!isOffered(entry, to)) return `${pair} to a yanked version`;
    if (to <= positionOf(entry, running)) return `${pair} to a version that is not newer`;
    taken.add(pair);
    paid.add(slotKey(entry, upgrade.deployment_id, to));
  }
  if (paid.size > slots) return `${paid.size} slots used of ${slots}`;
  if (paid.size === slots) return null;
  for (const [deploymentId, open] of exposures) {
    const deployment = deployments.get(deploymentId);
    if (!isOpen(input, deployment, day)) continue;
    for (const advisoryId of open.keys()) {
      const { ecosystem, package: name } = advisories.get(advisoryId);
      const key = packageKey(ecosystem, name);
      if (taken.has(pairKey(deploymentId, key))) continue;
      const entry = catalog.packages.get(key);
      const from = positionOf(entry, deployment.packages.get(key));
      if (oldestCloser(entry, from, catalog.spans.get(advisoryId)) >= 0) {
        return `a free slot while ${deploymentId}/${advisoryId} could be closed`;
      }
    }
  }
  return null;
}
