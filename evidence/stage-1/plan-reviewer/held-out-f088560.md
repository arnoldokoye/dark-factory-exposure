# Stage 1 Held-Out Paired Evaluation — `f088560cc8c148c1adf293715bfd7302e59293a9`

- **Revision:** `f088560cc8c148c1adf293715bfd7302e59293a9` (clean `git status`, 0 symlinks, 0 nested `.git`, 0 committed build/runtime artifacts)
- **Mode:** Host Node `v22.16.0` (no Docker, per Delivery Manager instruction; isolated Docker gate & acceptance owned and passed by Code Reviewer)
- **Command (exit `0`):**
  ```sh
  /Users/arnoldokoye/Applications/darkfactory/starfield-buildathon-2026/.venv/bin/python \
    /Users/arnoldokoye/Applications/darkfactory/band-work/checks/stage-1/plan-reviewer/measure.py \
    --mode node --held-out \
    --out /Users/arnoldokoye/Applications/darkfactory/band-work/checks/stage-1/plan-reviewer/held-out-f088560.json
  ```
- **Raw JSON evidence:** `/Users/arnoldokoye/Applications/darkfactory/band-work/checks/stage-1/plan-reviewer/held-out-f088560.json`

## Closed Held-Out Paired Results (`PLANNER=start` vs `PLANNER=best`)

All 6 held-out quarters passed `world_1` legality and `audit` in both modes. **Losses to reference: 0/6.**

| Variant | Seed | `start` loss | `best` loss | Score | `best` slowest HTTP |
| --- | ---: | ---: | ---: | ---: | ---: |
| `held_standard_90d` | 99101 | 67,317,028 | 34,511,512 | 48.7 | 0.0087 s |
| `held_standard_90d` | 99102 | 71,579,900 | 36,186,776 | 49.4 | 0.0113 s |
| `held_standard_90d` | 99103 | 62,910,327 | 24,460,104 | 61.1 | 0.0096 s |
| `held_dense_90d` (120d/30p/350a) | 99201 | 24,179,723 | 10,713,087 | 55.7 | 0.0096 s |
| `held_dense_90d` (120d/30p/350a) | 99202 | 23,638,383 | 10,654,179 | 54.9 | 0.0033 s |
| `held_largest_180d` (`world_1.largest()`) | 99301 | 237,994,337 | 78,108,425 | 67.2 | 0.0108 s |

### Per-Variant Summary
- `held_standard_90d`: mean **53.07**, worst **48.7**, losses to ref **0**
- `held_dense_90d`: mean **55.30**, worst **54.9**, losses to ref **0**
- `held_largest_180d`: mean **67.20**, worst **67.2**, losses to ref **0**
- **Overall (6 quarters):** mean **56.17**, worst **48.7**, losses to ref **0**

## Per-Operation Slowest Latencies at `world_1.largest()` (seed 99301, 180d, 10,392 calls, `PLANNER=best`)
- `POST /plans`: `0.0108 s`
- `POST /advisories`: `0.0050 s`
- `POST /_test/reset`: `0.0043 s`
- `POST /deployments/{id}/scans`: `0.0034 s`
- `POST /releases`: `0.0023 s`
- `GET /exposures`: `0.0019 s`
- `POST /deployments/{id}/changes`: `0.0012 s`
- `POST /advisories/{id}/exploited`: `0.0011 s`
- `GET /deployments/{id}`: `0.0007 s`
- `POST /tokens`: `0.0007 s`
- `GET /advisories/{id}`: `0.0006 s`
- `GET /summary`: `0.0006 s`

## 50-Way Concurrent Load & Export/Import (host Node, after 10 days of `largest()`)
- 50 concurrent reads (`GET /summary`, `GET /exposures?limit=100`): statuses `[200]`, max `0.0374 s`, mean `0.0224 s`
- 50 concurrent distinct writes (`POST /releases`): statuses `[201]`, max `0.0415 s`, mean `0.0247 s`
- 50 concurrent identical idempotent writes (`POST /releases`): statuses `[201]`, `1` unique body, max `0.0375 s`, mean `0.0231 s`
- `GET /_test/export` (948,166 bytes): `200` in `0.0759 s`; `POST /_test/import`: `204` in `0.0950 s`
- Boot to `GET /health` 200: `0.437 s` (`start`), `0.127 s` (`best`)

## Verdict
**READY / PASS** on `f088560cc8c148c1adf293715bfd7302e59293a9`. No variant average or individual seed lost to the §14 reference, all audits passed, and every operation at `largest()` and 50-way concurrency stayed well below the 1 s / 10 s limits.
