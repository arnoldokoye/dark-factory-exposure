// The planner: `makePlan(input)` returns the day's upgrades. It does no I/O, reads no clock and
// never changes its input. Days may be numbers or BigInts; PLANNER=start|best picks the policy (default best).
import { planBest } from './best.js';
import { buildCatalog } from './catalog.js';
import { planProblem } from './check.js';
import { withSmallDays } from './common.js';
import { ranOut } from './site.js';
import { planStart } from './start.js';

const POLICIES = { start: planStart, best: planBest };

export function makePlan(given, policy = process.env.PLANNER || 'best') {
  const chosen = POLICIES[policy];
  if (!chosen) throw new Error(`PLANNER must be start or best, not ${policy}`);
  const input = withSmallDays(given);
  const catalog = buildCatalog(input);
  if (chosen === planStart) return planStart(input, catalog);
  try {
    const upgrades = chosen(input, catalog);
    const problem = planProblem(input, upgrades, catalog);
    if (problem === null) {
      if (ranOut(catalog)) console.error(`planner: day ${given.day}: not every set of upgrades could be checked`);
      return upgrades;
    }
    console.error(`planner: day ${given.day}: ${problem}; using the starting policy`);
  } catch (error) {
    console.error(`planner: day ${given.day}: ${error.stack}; using the starting policy`);
  }
  return planStart(input, catalog);
}
