// The planner: `makePlan(input)` returns the day's upgrades. It does no I/O, reads no clock and
// never changes its input. Days may be numbers or BigInts; PLANNER=start|best picks the policy (default best).
import { planBest } from './best.js';
import { buildCatalog } from './catalog.js';
import { UNPROVEN, isUnderfilled, planProblem } from './check.js';
import { withSmallDays } from './common.js';
import { useAllSlots } from './spare.js';
import { planStart } from './start.js';

const MOST_ROUNDS = 3;             // of adding a set the check found, before all slots are used up
const POLICIES = { start: planStart, best: planBest };

export function makePlan(given, policy = process.env.PLANNER || 'best') {
  if (!Object.hasOwn(POLICIES, policy)) throw new Error(`PLANNER must be start or best, not ${policy}`);
  const input = withSmallDays(given);
  const catalog = buildCatalog(input);
  const complain = (text) => console.error(`planner: day ${given.day}: ${policy}: ${text}`);

  /** The policy's plan with its problem, after free slots that break rule 4, or may, have been used up. */
  const planBy = (plan) => {
    let upgrades = plan(input, catalog);
    let problem = planProblem(input, upgrades, catalog);
    for (let round = 0; catalog.missed && round < MOST_ROUNDS; round += 1) {
      upgrades = [...upgrades, ...catalog.missed];
      problem = planProblem(input, upgrades, catalog);
    }
    if (!isUnderfilled(problem)) return { upgrades, problem };
    const full = useAllSlots(input, upgrades, catalog);
    if (full.length === upgrades.length) return { upgrades, problem };
    return { upgrades: full, problem: planProblem(input, full, catalog) };
  };

  if (policy !== 'start') {
    try {
      const { upgrades, problem } = planBy(POLICIES[policy]);
      if (problem === null) return upgrades;
      complain(problem);
      if (problem === UNPROVEN) return upgrades;       // the starting policy could prove no more
    } catch (error) {
      complain(error.stack);
    }
  }
  const { upgrades, problem } = planBy(planStart);
  if (problem !== null) complain(`starting policy: ${problem}`);
  return upgrades;
}
