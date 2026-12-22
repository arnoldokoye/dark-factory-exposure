// The planner: `makePlan(input)` returns the day's upgrades. It does no I/O, reads no clock and
// never changes its input; PLANNER=start|best picks the policy (default best).
import { planBest } from './best.js';
import { planProblem } from './check.js';
import { planStart } from './start.js';

const POLICIES = { start: planStart, best: planBest };

export function makePlan(input, policy = process.env.PLANNER || 'best') {
  const chosen = POLICIES[policy];
  if (!chosen) throw new Error(`PLANNER must be start or best, not ${policy}`);
  if (chosen === planStart) return planStart(input);
  try {
    const upgrades = chosen(input);
    const problem = planProblem(input, upgrades);
    if (problem === null) return upgrades;
    console.error(`planner: day ${input.day}: ${problem}; using the starting policy`);
  } catch (error) {
    console.error(`planner: day ${input.day}: ${error.stack}; using the starting policy`);
  }
  return planStart(input);
}
