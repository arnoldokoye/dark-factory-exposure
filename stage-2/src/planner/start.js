// The starting policy, exactly as spec section 14 words it.
import { buildCatalog, oldestCloser } from './catalog.js';
import { byText, inWindow, pairKey, weightOn } from './common.js';

export function planStart(input, catalog = buildCatalog(input)) {
  const { day, slots, deployments, advisories, exposures } = input;
  const ranked = [];
  for (const [deploymentId, open] of exposures) {
    const deployment = deployments.get(deploymentId);
    if (!inWindow(deployment, day)) continue;
    for (const [advisoryId, exposure] of open) {
      const advisory = advisories.get(advisoryId);
      const running = deployment.packages.get(advisory.package);
      const version = oldestCloser(catalog, running, advisory);
      if (version === null) continue;
      ranked.push({
        deploymentId, advisoryId, package: advisory.package, version,
        weight: weightOn(day, deployment.criticality, advisory, exposure.fix_by),
      });
    }
  }
  ranked.sort((a, b) => b.weight - a.weight
    || byText(a.deploymentId, b.deploymentId) || byText(a.advisoryId, b.advisoryId));

  const upgrades = [];
  const taken = new Set();
  for (const row of ranked) {
    if (upgrades.length >= slots) break;
    const key = pairKey(row.deploymentId, row.package);
    if (taken.has(key)) continue;
    taken.add(key);
    upgrades.push({ deployment_id: row.deploymentId, package: row.package, version: row.version });
  }
  return upgrades;
}
