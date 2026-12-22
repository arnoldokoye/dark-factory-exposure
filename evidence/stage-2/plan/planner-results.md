# Stage 2 planner: measured results (commit 7a85075)
Score = share of our own stage-2 starting policy's loss removed. Offline JS copy of `world_2`'s day loop (`lab/`). Seeds 1-12 for choosing, 101-106 for confirming.
The kit's `world_2.World` accepted every plan of start and best on seeds 101 and 102 and computed the same losses.

| Seeds | best |
|---|---|
| 101-106 (fresh) | mean 62.9 (55.9-67.5) |
| 1-12 (choosing) | mean 63.6 |
| largest size, 2 quarters | 66.9, 68.8 |

**Correction:** the commit message of 7a85075 gives wrong numbers. Seeds 1-6 went from 63.3 to 64.3 (not 64.36), and fresh seeds average 62.9, not 65.4.

Kept: free joiners +0.54 (se 0.21); spare slots for prevention, together +0.77 (se 0.26), both on seeds 1-6; join whenever it saves today +0.27 (se 0.05), seeds 1-12.
With 1,000 slots a day the same policy scores 88.8 and 81.1 on seeds 1 and 2 (58.8 and 56.2 before these changes).

Rejected (d, se; seeds 1-12 unless noted): lifetime pressure on shared packages x0 -1.65 (0.42, seeds 1-6), x2 -0.70 (0.14), x4 -2.25 (0.24); plain pressure x0.5 -0.28 (0.14), x2 -0.22 (0.13);
longest life 100 days -0.61 (0.15) plain, -0.12 (0.08) shared; residual terms within 0.13; idle deployments counted in a slot's worth 0.0-0.02; weaker waiting value 0 to -0.23 (0.10); fix delay 1 day +0.01 (0.03).

## Over HTTP (commit 1d5fc3b on the host, no Docker; real `world_2` play + audit)
Losses equal the offline copy: seed 101 start 53,325,461, best 20,693,008 (61.2); seed 102 best 19,334,970 (64.0); largest size seed 7 best 54,494,789 (66.9).
Slowest request 0.42-0.64 s with four quarters at once next to a Docker run (load average about 8); 85 ms for one quarter alone.
