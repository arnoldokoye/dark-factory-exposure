// Rules 3 and 4 of spec section 1, checked on a finished plan.
import { compareVersions } from '../versions.js';
import { inWindow, oldestCloser, pairKey } from './common.js';

/** Why `upgrades` is not a lawful plan for `input`, or null when it is. */
export function planProblem(input, upgrades) {
  const { day, slots, deployments, releases, advisories, exposures } = input;
  if (upgrades.length > slots) return `${upgrades.length} upgrades for ${slots} slots`;
  const taken = new Set();
  for (const upgrade of upgrades) {
    const key = pairKey(upgrade.deployment_id, upgrade.package);
    const deployment = deployments.get(upgrade.deployment_id);
    const running = deployment?.packages.get(upgrade.package);
    if (running === undefined) return `${key} is not running`;
    if (!inWindow(deployment, day)) return `${key} is outside its windows`;
    if (taken.has(key)) return `${key} is upgraded twice`;
    if (!releases.get(upgrade.package)?.includes(upgrade.version)) return `${key} to an unreleased version`;
    if (compareVersions(upgrade.version, running) <= 0) return `${key} to a version that is not newer`;
    taken.add(key);
  }
  if (upgrades.length === slots) return null;
  for (const [deploymentId, open] of exposures) {
    const deployment = deployments.get(deploymentId);
    if (!inWindow(deployment, day)) continue;
    for (const advisoryId of open.keys()) {
      const advisory = advisories.get(advisoryId);
      const running = deployment.packages.get(advisory.package);
      if (!taken.has(pairKey(deploymentId, advisory.package))
        && oldestCloser(releases.get(advisory.package), running, advisory) !== null) {
        return `a free slot while ${deploymentId}/${advisoryId} could be closed`;
      }
    }
  }
  return null;
}
