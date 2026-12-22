// Rules 3 and 4 of spec section 1 with the slots, yanks and freezes of stage 2 and the requirements
// of stage 3, checked on a finished plan. Accepted exposures (stage 4) do not count for rule 4.
import { packageKey } from '../versions.js';
import { Paid, buildCatalog, covers, isOffered, oldestCloser, positionOf, upgradeTo } from './catalog.js';
import { isAccepted, isOpen, pairKey } from './common.js';
import { INCONCLUSIVE, Site, WORK, allowWork, ranOut } from './site.js';

const FREE_SLOT = 'a free slot';

/** The verdict on a plan with free slots when the search could neither find nor rule out a set that
 *  closes an exposure. Such a plan may break rule 4. */
export const UNPROVEN = `${FREE_SLOT}, and whether it could close an exposure is not settled`;

/** Whether `problem` is one that using up the slots solves. */
export const isUnderfilled = (problem) => problem !== null && problem.startsWith(FREE_SLOT);

/** Why `upgrades` is not a lawful plan for `input`, or null when it is. When a set of upgrades would
 *  still close an exposure, `catalog.missed` holds it. */
export function planProblem(input, upgrades, catalog = buildCatalog(input)) {
  const { day, slots, deployments, advisories, exposures } = input;
  allowWork(catalog, WORK.check);
  catalog.missed = null;
  const sites = new Map();
  const siteOf = (id) => {
    if (!sites.has(id)) {
      const known = catalog.sites.get(id);   // one the planner left alone still knows what cannot be done
      sites.set(id, known?.version === 0 ? known : new Site(catalog, deployments.get(id)));
    }
    return sites.get(id);
  };
  const paid = new Paid();
  for (const upgrade of upgrades) {
    const key = packageKey(upgrade.ecosystem, upgrade.package);
    const pair = pairKey(upgrade.deployment_id, key);
    const deployment = deployments.get(upgrade.deployment_id);
    if (!deployment?.packages.has(key)) return `${pair} is not running`;
    if (!isOpen(input, deployment, day)) return `${pair} is outside its windows or frozen`;
    const site = siteOf(upgrade.deployment_id);
    const entry = catalog.packages.get(key);
    const pack = site.packs.get(entry);
    if (pack.moved) return `${pair} is upgraded twice`;
    const to = positionOf(entry, upgrade.version);
    if (to === undefined) return `${pair} to an unreleased version`;
    if (!isOffered(entry, to)) return `${pair} to a yanked version`;
    if (to <= pack.from) return `${pair} to a version that is not newer`;
    site.move(pack, to);
    paid.add(entry, to);
  }
  if (paid.count > slots) return `${paid.count} slots used of ${slots}`;
  for (const [id, site] of sites) {
    const broken = site.broken();
    if (broken) return `${id}: ${broken}`;
  }
  if (paid.count === slots) return null;
  for (const [id, open] of exposures) {
    if (!isOpen(input, deployments.get(id), day)) continue;
    const site = siteOf(id);
    const closing = new Map();     // package -> the spans of its open exposures that might close
    for (const [advisoryId, exposure] of open) {
      if (isAccepted(exposure, day)) continue;
      const { ecosystem, package: name } = advisories.get(advisoryId);
      const pack = site.packs.get(catalog.packages.get(packageKey(ecosystem, name)));
      const spans = catalog.spans.get(advisoryId);
      if (pack.moved || oldestCloser(site.candidates(pack), pack.from, spans) < 0) continue;
      if (!closing.has(pack)) closing.set(pack, []);
      closing.get(pack).push(spans);
    }
    for (const [pack, lists] of closing) {
      const closes = (at) => lists.some((spans) => !covers(spans, at));
      const set = site.smallestSet(pack, closes, slots - paid.count, paid, true);
      if (set && set !== INCONCLUSIVE) {
        catalog.missed = set.map(([{ entry }, to]) => upgradeTo(entry, id, to));
        return `${FREE_SLOT} while an exposure of ${pairKey(id, pack.entry.key)} could be closed`;
      }
    }
  }
  return ranOut(catalog) ? UNPROVEN : null;
}
