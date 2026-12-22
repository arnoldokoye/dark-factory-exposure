# Stage 2 latency follow-up

**APPROVE** `123b228dd8b33fda0cc06d30af18df94d2fb6eb2`, a direct child of `1d5fc3b58df40c381759ccb376b906c886f08b84`. The commit changes only `stage-2/src/planner/best.js`, `catalog.js`, and `start.js`. The frozen Stage 1 tree is unchanged, and `git diff --check 1d5fc3b 123b228` exited 0.

| Check | Exit | Result |
| --- | ---: | --- |
| `review_run2.py 123b228dd8b33fda0cc06d30af18df94d2fb6eb2 --out checks/stage-2/code-reviewer/speed-123b228 --only acceptance --groups full_volume skewed_volume` | 0 | Both 180,000-exposure fixtures passed on the internal bridge with 2 vCPU and 3 GiB. |
| `python -m harness run --track exposure --repo /Users/arnoldokoye/Applications/darkfactory/band-work/result --stage 2 --mode isolated --out /Users/arnoldokoye/Applications/darkfactory/band-work/checks/stage-2/code-reviewer/speed-123b228/shipped` | 0 | Stage 1 8/8, Stage 2 12/12, claimed Stage 2. The report names the exact commit. |

The balanced plan took **0.288 s** and returned **7,877 upgrades**, the same count as the earlier balanced test on `1d5fc3b`. The concentrated cases took **0.258 s** (crane), **0.244 s** (heron), **0.117 s** (plain), and **0.202 s** (wren). Fifty concurrent full-volume reads took at most **0.127 s**. Full-volume export and import took **0.345 s** and **0.536 s**.

The reviewed changes cache version positions and closing choices within each plan, preserve the literal policy's weight and ID ordering, and allow the price loop to stop at a fixed point. The price aggregation preserves bidder membership and summation order. In valid state, a newly hit advisory has no open exposure for the installed version, so the local weight lookup preserves its fresh weight.

Both full-volume plan measurements are under the one-second requirement. The earlier 0.728 s balanced measurement came from a separate run with different host load. The supplemental 64.4 score remains evidence for the parent commit. This scoped recheck did not generate a fresh score for the latency follow-up.

Raw evidence is in `acceptance.log`, `commands.log`, `run.json`, and `shipped/report.json`. The automatic next-stage probe log was left unopened.
