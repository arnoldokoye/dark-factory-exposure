# Stage 1 planner: measured results
Score = share of the starting policy's loss removed (`held.quarter_score` without its rounding), in an offline JS copy of `world_1`'s day loop (`lab/`).
Seeds 1-12 were used for choosing; 101-106, 111-116 only for confirming. d = mean paired difference, se = its standard error.

| Policy (committed efa4022) | Seeds | Mean |
|---|---|---|
| best | 12 fresh | 54.3 (48.6-59.2) |
| best | 12 choosing | 58.3 |
| best, largest volume (300 deployments, 600 advisories, 180 days) | 2 | 68.1, 62.3; slowest plan 26 ms on the Mac |

Ceiling: Lagrangian bound with perfect foresight and near-exact per-pair DP: 69.6, 69.8, 69.5 on seeds 101, 102, 104 (best: 48.6, 54.7, 48.8).
It is an estimate: overdue dates in the DP count from publication. Slots bind: 45 slots a day instead of 36/12 gave 77 on seed 1, unlimited 90.

## Kept, in order (scores on the first few seeds)
aggregate by package 48 -> weight over a week with exploit chance ~54 -> prices over coming windows ~55.5 -> lifetime term +1.6
-> wait for announced fixes +1.5 (se 0.11) -> residual term +0.6 (se 0.07) -> per-weekday slots +0.45 (se 0.12)

## Rejected
| Idea | d | se |
|---|---|---|
| waiting-gap exponent, 30-day horizon | -1.7 to -4.3 | 0.4-0.7 |
| preventive value with long horizon | -6 to -19 | 0.6-2.0 |
| preventive value, one week, x1/x3/x7 | 0.0 | 0.02-0.10 |
| 28-day discounted saving | -0.2 | 0.30 |
| 14-day lookahead instead of 7 (twice the work) | about -0.1 to +0.2 | 0.07 |
| stronger lifetime pressure (x3) | -0.46 | 0.07 |
| stronger residual term (x2/x4) | 0.0 | 0.08-0.13 |
| fix delay 1 or 3 days instead of 2 | 0.0 | 0.05 |
| ignoring likelihood | -0.47 | 0.23 |
Perfect knowledge of exploit days would add only 1.2 (se 0.34).

## Next idea if later stages need it
Sample future advisories per package from learned rates and solve each pair's DP at slot prices (hindsight optimisation).

## Over HTTP (commit 0cbe56d on the host, no Docker; real `world_1` play + audit)
Seed 101: start 60,511,049 (identical to the offline copy), best 31,491,059 = 48.0. That commit does not pass `plans` yet; with it the offline copy gives 48.6.
Largest quarter, seed 7: play and audit pass; slowest request 38 ms.
