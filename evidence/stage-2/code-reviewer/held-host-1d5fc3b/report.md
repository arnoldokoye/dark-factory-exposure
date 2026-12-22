# Stage 2 held-out sample on the approved commit

Revision `1d5fc3b58df40c381759ccb376b906c886f08b84`. Host Node v22.16.0 served an exact Git archive of the committed Stage 2 tree. The host score runner exited **0**. It used no Docker.

```sh
/Users/arnoldokoye/Applications/darkfactory/starfield-buildathon-2026/.venv/bin/python \
  -u -B checks/stage-2/code-reviewer/held_host2.py 1d5fc3b58df40c381759ccb376b906c886f08b84 \
  --out checks/stage-2/code-reviewer/held-host-1d5fc3b
```

| Profile | Seed | Starting loss | Improved loss | Estimated score |
| --- | ---: | ---: | ---: | ---: |
| Standard, 90 days | 216130416443438 | 61,407,269 | 17,371,111 | 71.7 |
| Standard, 90 days | 51164207426719 | 42,313,401 | 19,276,126 | 54.4 |
| Standard, 90 days | 130600364407829 | 61,907,383 | 19,779,864 | 68.0 |
| Dense, 90 days | 157468306463789 | 18,452,235 | 7,711,291 | 58.2 |
| Dense, 90 days | 228043002945732 | 22,527,617 | 8,584,904 | 61.9 |
| Largest, 180 days | 263327365354827 | 168,730,893 | 46,802,546 | 72.3 |

All 12 simulator and plan-legality audits passed, and the starting plans matched the independent literal-policy oracle. Mean estimated score **64.4**. The improved planner reduced total loss by **255,812,956** and was ahead on all six quarters. The largest quarter scored **72.3**. The slowest scored request was **0.604 s**.

The seeds were generated before either mode ran. These are held-out sample quarters, separate from the official judging quarters. This report applies to the pre-optimization commit only. See `run.json`, `start.json`, `best.json`, and `comparison.json` for retained results.

The Plan Reviewer ran a separate host sample on the same parent commit. Its retained JSON records an initial one-second scan timeout on the final 180-day seed. The accompanying report records a passing fresh-database rerun at score 77.0 and a six-pair mean of 58.78 when that rerun is included. The raw JSON preserves the original failure. The isolated performance follow-up is recorded for its own revision.
