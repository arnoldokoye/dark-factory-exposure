# Stage 3 planner: results

Score = share of the starting policy's loss removed, offline copy of `world_3` (losses equal to the kit's `World` on 5 recorded quarters with best, 3 with start; no rule breach).

| Version | Quarters | Mean | Lowest |
|---|---|---|---|
| eba6cdd, first with sets | seeds 1-2 x 3 profiles | 69.7 | 58.2 |
| 613196e | seeds 1-6 x 3 profiles (used for choosing) | 74.56 | 58.2 |
| 037cd54 and later | seeds 101-104 x 3 profiles (fresh) | **79.28** | 68.2 |
| 037cd54 and later | largest, seed 7, 3 profiles | 83.85 | 78.1 |

Where loss sits. Start: about 80 % in exposures only a set of 2 to 5 upgrades closes. Best: about 70 % in `plain`, which gets a slot per upgrade.
Slots x1000 for the starting policy removes 88 to 96 % of its loss, so slots, not requirements, are the limit.

## Kept
| Change | Paired gain |
|---|---|
| Waiting counts 0.7, pressure of new advisories 0.5 | +0.42 (se 0.10) on 18; +0.20 (0.07) on 12 fresh; +0.88 (0.22) on 3 largest |

## Rejected (difference to the version of that time, se)
| Idea | Result |
|---|---|
| Value over 52 days instead of one week x life | -3.53 (0.65); with less weight on waiting +0.09 (0.32) |
| Slot price from a first pass | 0.00 (0.00) |
| Also offer the best lone upgrade beside a set | -0.07 (0.11) |
| Extra value for being less far behind the newest | -0.18 (0.15) to -0.76 (0.37) |
| Four shared versions instead of two | 0.00 |
| Life at most 20 / 80 / 200 days | +0.13 (0.13) / -0.15 (0.09) / -0.46 (0.16) |
| Slot price in waiting x0.5 / x2 | -0.04 (0.23) / +0.07 (0.16) |
| Offering every version (`ALLT`) | not scored: far too slow, stopped |

## Correctness and time
- `smallestSet` against trying every set: 0 differences in the last runs (over 300,000 random cases since the last fix). It found two real bugs on the way: releases that require only unreleased packages, and two versions wrongly treated as alike.
- Generated quarters: about 15 ms a plan, 34 ms at most when run two at a time.
- Full volume, 180,000 exposures, 10 cyclic requirements per release, `planBest` alone on the busy Mac: 0.3 to 1.1 s by pattern. The slowest are random ranges (1.05 s) and "up to a few versions ahead" with 1,000 slots (1.08 s). **Not timed in the container.**
- Search limit: 60,000 steps (`MOST_STEPS`); reaching it is logged. The test cases above used under 300.

## Search limit (after 4a9aaec)

- Correction: the old limit of 60,000 steps IS reachable. `lab/hard.mjs` seed 3 passed it in 2 of 65 searches (one deployment, 30 packages, 100 releases, random ranges), and single searches took up to 24.7 s. Steps did not bound time; the limits now count work.
- Design: `smallestSet` answers a set, null (proved none) or INCONCLUSIVE. `best` and the check only ask whether any set exists; `start` still asks for the smallest. On an underfilled plan the check found wanting, `index.js` adds the set the check found (3 rounds at most), then `spare.js` uses up free slots with lawful upgrades, least harmful first. A plan with no free slot satisfies rule 4 without a proof.
- Remaining limit: inconclusive and too few lawful upgrades found to fill the slots. The plan is returned and logged as unproven. In `lab/whole.mjs` (hard random requirements) that was 28 of 172 plans at the committed limits; it did not occur in the generated quarters compared.
- Paired score against 4a9aaec at the committed limits, 19 quarters: d 0.00, se 0.00.
- `lab/e2e.mjs`, 180,000 exposures, busy Mac: 0.3 to 0.9 s a plan; random pattern was 1.0 to 1.6 s at 4a9aaec.
