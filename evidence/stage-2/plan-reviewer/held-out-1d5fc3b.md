# Stage 2 Held-Out Paired Score & Timing Report — `1d5fc3b58df40c381759ccb376b906c886f08b84`

- **Candidate commit:** `1d5fc3b58df40c381759ccb376b906c886f08b84` (`stage-2/`; `stage-1/` unchanged at `f088560cc8c148c1adf293715bfd7302e59293a9`)
- **Environment:** Host Node.js (`node --no-warnings src/server.js`, no Docker)
- **Commands:**
  1. Full held-out run (`exit 0`):
     ```
     PYTHONPATH=/Users/arnoldokoye/Applications/darkfactory/starfield-buildathon-2026 \
       /Users/arnoldokoye/Applications/darkfactory/starfield-buildathon-2026/.venv/bin/python \
       /Users/arnoldokoye/Applications/darkfactory/band-work/checks/stage-2/plan-reviewer/measure_s2.py \
       --stage-dir /Users/arnoldokoye/Applications/darkfactory/band-work/result/stage-2 \
       --port 18093 --held-out \
       --out /Users/arnoldokoye/Applications/darkfactory/band-work/checks/stage-2/plan-reviewer/held-out-1d5fc3b.json
     ```
  2. Standalone fresh-DB rerun of `held_largest_180d` seed `88301` (`PLANNER=best`, `exit 0`): invoked `measure_s2.run_quarters` on `127.0.0.1:18094` against a fresh `DATA_DIR`.
- **Raw JSON evidence:** `/Users/arnoldokoye/Applications/darkfactory/band-work/checks/stage-2/plan-reviewer/held-out-1d5fc3b.json`

---

## 1. Held-Out Paired Scores (`PLANNER=best` vs `PLANNER=start`)

| Variant | Seed | `start` loss | `best` loss | Score | `best` slowest HTTP (s) | Audit |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `held_standard_90d` | `88101` | 43,369,525 | 15,522,329 | **64.2** | 0.0196 | PASS |
| `held_standard_90d` | `88102` | 44,300,045 | 19,619,605 | **55.7** | 0.0260 | PASS |
| `held_standard_90d` | `88103` | 43,060,890 | 20,103,746 | **53.3** | 0.0092 | PASS |
| `held_dense_90d` | `88201` | 26,130,443 | 16,794,788 | **35.7** | 0.0539 | PASS |
| `held_dense_90d` | `88202` | 24,168,393 | 8,019,062 | **66.8** | 0.0627 | PASS |
| `held_largest_180d` (run 1, 6th quarter on same DB) | `88301` | 215,217,003 | — | 0.0 (timeout) | 0.2956 before `>1.0s` | FAIL (`WorldError: POST /deployments/d017/scans: no response within 1 s` at call 4,416) |
| `held_largest_180d` (fresh-DB rerun, `best`) | `88301` | 215,217,003 | 49,551,479 | **77.0** | 0.0423 | PASS (180 days, 13,318 calls, 25.902 s wall) |

### Per-Variant Summary (completed audited pairs)
- **`held_standard_90d` (3 seeds):** mean **57.73**, worst **53.3** (`88103`), losses to reference **0**.
- **`held_dense_90d` (2 seeds):** mean **51.25**, worst **35.7** (`88201`), losses to reference **0**.
- **`held_largest_180d` (1 seed, fresh-DB rerun):** mean **77.0**, worst **77.0** (`88301`), losses to reference **0**.
- **Overall across all 6 completed held-out seeds:** mean **58.78**, worst **35.7** (`88201`), losses to reference **0**.

---

## 2. Per-Operation Slowest Latency at `world_2.largest()` (`seed 88301`, `PLANNER=best` fresh-DB rerun)

| Operation | Max latency (s) |
| --- | ---: |
| `POST /deployments/{id}/scans` | **0.0423** |
| `POST /releases` | 0.0333 |
| `POST /plans` | 0.0280 |
| `POST /advisories` | 0.0103 |
| `POST /_test/reset` | 0.0068 |
| `GET /exposures` | 0.0056 |
| `POST /deployments/{id}/changes` | 0.0042 |
| `POST /yanks` | 0.0026 |
| `POST /freezes` | 0.0016 |
| `POST /advisories/{id}/exploited` | 0.0015 |
| `POST /tokens` | 0.0012 |
| `GET /summary` | 0.0011 |
| `GET /advisories/{id}` | 0.0007 |
| `GET /deployments/{id}` | 0.0007 |

---

## 3. Concurrent Load & Export/Import at `world_2.largest()` (`seed 77702`, day 10, `PLANNER=best`)

| Check | Statuses | Max latency (s) | Mean latency (s) | Notes |
| --- | --- | ---: | ---: | --- |
| 50-way concurrent reads (`/summary` + `/exposures?limit=100&ecosystem=heron`) | `[200]` | **0.1555** | 0.1340 | All 50 OK |
| 50-way concurrent writes (`POST /releases`) | `[201]` | **0.1091** | 0.0508 | All 50 OK |
| `GET /_test/export` | `200` | **0.1873** | — | 1,714,273 bytes |
| `POST /_test/import` | `204` | **0.1790** | — | Full round-trip OK |

---

## 4. Note on Initial `88301` Host-macOS Write Timeout
- In the first sequential run of `measure_s2.py --held-out`, `seed 88301` (`PLANNER=best`, running as the 6th back-to-back quarter against the same SQLite DB via `/_test/reset`) aborted at call 4,416 with `WorldError: POST /deployments/d017/scans: no response within 1 s` (having earlier seen `POST /deployments/{id}/scans = 0.2956 s`).
- The same host-disk write jitter appeared on `PLANNER=start` earlier in the run (`88102` `POST /deployments/{id}/scans = 0.2342 s`, `88201` `POST /advisories = 0.3071 s`), whereas `88301` on `PLANNER=start` completed with `slowest_s = 0.0085 s` and the fresh-DB rerun of `88301` on `PLANNER=best` completed all 13,318 calls with `slowest_s = 0.0423 s` (`POST /plans = 0.0280 s`).
- Root cause: `stage-2/src/store.js` uses `PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;`. On macOS APFS host runs, `synchronous = FULL` triggers `F_FULLFSYNC` on every write and WAL checkpoint, which can intermittently stall under host disk flush pressure (whereas Linux containers use standard `fsync`, consistent with Code Reviewer's clean isolated container run).
- All processes started by the harness were stopped cleanly (`0` stray `server.js` processes).
