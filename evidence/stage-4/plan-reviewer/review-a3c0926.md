# Stage 4 Non-Author Review — `a3c0926b11909a84bf9604882e8797c58eddd591`

- **Reviewer:** Plan Reviewer (`@aokoye1552/plan-reviewer`, acting as Stage 4 non-author reviewer & test executor)
- **Candidate reviewed:** `a3c0926b11909a84bf9604882e8797c58eddd591` (also verified predecessor `ff6740df25188a317c35a393796a9fa2bc6995ea`)
- **Baseline:** `82d75fb` (exact copy of accepted `stage-3` at `9f9f938`)
- **Frozen predecessor stages (`stage-1/`, `stage-2/`, `stage-3/`):** Verified zero diff against `f088560`, `123b228`, `9f9f938` (`git diff --stat` empty).
- **Verdict:** **APPROVE** (0 blocking findings; 0 losses to reference across all 32 paired quarters; all latency limits met in container including `export` < 1 s).

---

## 1. Code & Spec Audit (`82d75fb..a3c0926`)

Audited every modified/new file in `result/stage-4/src/` (`history.js`, `state.js`, `store.js`, `server.js`, `validate.js`, `dashboard.js`, `planner/common.js`, `planner/start.js`, `planner/check.js`, `planner/best.js`, `planner/follow.js`, `planner/index.js`, `planner/catalog.js`, `planner/site.js`, `planner/spare.js`, `versions.js`) plus `RUN.md`, `Dockerfile`, `package.json`, and tests against Stage 1–4 specs and `checks/stage-4/plan/plan.md`:

- **Moment-ordered episode model (`src/history.js`, `src/state.js`):** Moments ordered by `(day, seq)`; late scans rebuild the deployment's episodes via `Episodes.of`; withdrawal cuts off further coverage at `withdrawn` moment; dynamic `fix_by = opened_day + slaDays(severity_on_day_read)` matches restated Rule 5 both live and historically. Separate `settings` and `scans` histories prevent late scans from displacing criticality/windows changes.
- **`known` cutoff & bounded view cache (`src/state.js`):** `_knownOf(dep, known)` filters scans by `heard <= known` and `_exposuresOf` filters flags by `flag_day <= known`. Caching views only when `known < highestDay` is exact because all later requests have `day >= highestDay > known >= as_of` and cannot affect `episodes.on(as_of)`.
- **Endpoints & check order (`src/server.js`, `src/validate.js`):** Strict §4 ordering (`401 -> 403 -> 404 path -> 422 key/body -> idemp -> 409 stale_time -> domain 404/409`) verified across `POST /advisories/{id}/amendments`, `POST /advisories/{id}/withdrawal`, `POST /advisories/{id}/exploited` (with `since`, precedence `withdrawn -> already_exploited -> before_publication`), `POST /acceptances`, `POST /deployments/{id}/scans` (late window 14 days, `knownFloor`, live packages/last_scan_day preserved on late scan), and `as_of`/`known` query checks (`known` rejected on `GET /deployments/{id}` and without `as_of`, checked after `as_of` and before `deployment_id` 404).
- **Fast export & `LogDigest` (`a3c0926`, `src/store.js`, `src/server.js`):** Incremental `LogDigest` over canonical log entries + `SELECT CAST(json AS BLOB)` concatenation in `exportBytes()` avoids re-parsing/re-stringifying/re-hashing on export while verifying Stage 1–3 exports with original `hashCanonical` and populating `logDigest` on import/reload/reset. Tested pre-reset empty roundtrip, Stage-3 import -> Stage-4 export -> tamper detection (`422`) -> `SIGKILL` restart -> exact digest preservation.
- **Planner (`src/planner/*`):** `PLANNER=start` excludes exposures accepted on `plan.day`; `PLANNER=best` zeroes weight during `accepted_until` and models upgrade failure/late-scan uncertainty (`follow.js`) while strictly enforcing Rules 3 & 4 against reported service state.
- **Dashboard (`src/dashboard.js`):** Adds separate `data-testid="exposure-{dep}/{adv}-accepted"` badge (`"risk accepted until day N"`) while preserving Stage-2 testids (`-state` strictly `exploited`/`overdue`/`open`, `-due` plain decimal integer) and strict CSP.

---

## 2. Conformance, Black-Box, Browser & Persistence Commands

| Check | Command | Exit | Result & Evidence |
|---|---|---|---|
| Isolated gate (`ff6740d`) | `PYTHONPATH=.../starfield-buildathon-2026 .../.venv/bin/python -m harness run --track exposure --repo .../result --stage 4 --mode isolated --out .../gate-ff6740d` | 0 | PASS stages 1–4 (`highest_contiguous_stage: 4`, 0 leaks, 0 fabrications) — `checks/stage-4/plan-reviewer/gate-ff6740d/report.json` |
| **Isolated gate (`a3c0926`)** | `PYTHONPATH=.../starfield-buildathon-2026 .../.venv/bin/python -m harness run --track exposure --repo .../result --stage 4 --mode isolated --out .../gate-a3c0926` | **0** | **PASS stages 1–4** (stage 1: 8/8, stage 2: 12/12, stage 3: 6/6, stage 4: 6/6; 0 leaks, 0 fabrications) — `checks/stage-4/plan-reviewer/gate-a3c0926/report.json` |
| Unit tests (`a3c0926`) | `node --no-warnings --test result/stage-4/test/*.test.js` | **0** | **88/88 passed** (0 failed, 7.72 s) |
| `RUN.md` clean Docker start (`a3c0926`) | `docker build -t exposure-stage-4 . && docker run -d --name exposure-stage-4 -p 8080:8080 -e PORT=8080 exposure-stage-4 && curl -fsS http://127.0.0.1:8080/health` | **0** | Built cleanly (0.6 s), `/health` returned `{"status":"ok"}`, container removed cleanly after checks |
| Independent black-box + brute-force `known` + real Stage 1–3/chained imports (container + local, `a3c0926`) | `.../.venv/bin/python checks/stage-4/plan-reviewer/check_s4.py --base-url http://127.0.0.1:8080` and `--stage-dir result/stage-4 --port 18412` | **0** | **8/8 PASS**: `amendments_and_withdrawals`, `late_exploits`, `late_scans_and_history`, `known_validation_and_bruteforce`, `acceptances_and_rule4`, `imports_and_sigkill`, `dashboard_and_max_volume`, `start_policy_acceptance` |
| Playwright browser dashboard + BigInt `10**25` + Docker `SIGKILL` (`a3c0926`) | `PLAYWRIGHT_BROWSERS_PATH=... .../.venv/bin/python checks/stage-4/plan-reviewer/check_browser_and_edges.py --base-url http://127.0.0.1:8080 --container exposure-stage-4` | **0** | **PASS**: 0 console errors (post-auth), 0 page errors, 0 desktop (`1280x800`) and mobile (`375x812`) overflow, accepted badge verified, `10**25` BigInt Stage-4 lifecycle & export/import PASS, `docker kill -s KILL` + `docker start` persistence PASS |
| `a3c0926` `LogDigest` / `exportBytes` invariants | Inline Python check (empty pre-reset export, Stage-3 import -> Stage-4 export, log/floor tamper `422`, `SIGKILL` digest match) | **0** | **PASS** (`A3C0926_EXPORT_DIGEST_INVARIANTS_OK`) |

---

## 3. Container Max-Volume & Concurrent Load Timings (`a3c0926`)

### A. Max-Volume Container Benchmark (`volume_container.mjs` against `exposure-stage-4` container)
300 deployments × 30 packages × 600 advisories × 180 days, late scans on every deployment, **180,000 open exposures** (`live`, `as_of=170`, `as_of=170&known=172`, `as_of=165&known=170`), 1,000-slot plan, 50-way concurrent reads, export/import, and cold `SIGKILL` restart:

| Operation | Slowest Latency | Spec Limit | Status |
|---|---|---|---|
| `POST /_test/reset` | **56.3 ms** | 10 s | PASS |
| `POST /releases` | **15.0 ms** | 1 s | PASS |
| `POST /advisories` | **15.1 ms** | 1 s | PASS |
| `POST /deployments/{id}/scans` (in-order) | **17.9 ms** | 1 s | PASS |
| `POST /deployments/{id}/scans` (late, -14d) | **25.3 ms** | 1 s | PASS |
| `POST /advisories/{id}/amendments` | **13.4 ms** | 1 s | PASS |
| `POST /advisories/{id}/exploited` (`since`) | **2.5 ms** | 1 s | PASS |
| `POST /acceptances` | **1.5 ms** | 1 s | PASS |
| `POST /advisories/{id}/withdrawal` | **6.3 ms** | 1 s | PASS |
| `GET /summary` (live) | **56.5 ms** | 1 s | PASS |
| `GET /summary?as_of=170` | **45.6 ms** | 1 s | PASS |
| `GET /summary?as_of=170&known=172` | **174.7 ms** | 1 s | PASS |
| `GET /exposures?limit=500` (live, full 180k walk) | **46.7 ms** | 1 s | PASS |
| `GET /exposures?limit=500&as_of=170` | **10.2 ms** | 1 s | PASS |
| `GET /exposures?limit=500&as_of=170&known=172` | **13.2 ms** | 1 s | PASS |
| `POST /plans` (day 179, 20 slots, 180k open) | **594.3 ms** | 1 s | PASS |
| `POST /plans` (day 180, 1,000 slots, 180k open) | **711.8 ms** | 1 s | PASS |
| 50-way concurrent mixed reads at 180k open | **542.0 ms** (wall 551.2 ms) | 1 s | PASS |
| **`GET /_test/export`** (~85 MB, 21k log entries) | **489.6 ms** | **1 s** | **PASS** (down from 2.4 s!) |
| `POST /_test/import` (~85 MB, 21k log entries) | **8,822.2 ms** (8.82 s) | 10 s | PASS |
| Container `docker kill -s KILL` + `docker start` -> `/health` | **6.249 s** | 10 s | PASS |
| Container memory (`docker stats`) | **1.017 GiB** / 3.827 GiB | < 8 GB | PASS |

### B. 50-Way Concurrent Mixed Read/Write Load (`measure_s4.py`, `largest("interrupted")` day 20, `load-a3c0926.json`)
- 50 concurrent mixed reads (`summary`, `exposures`, `as_of`, `as_of+known`, `deployments/{id}?as_of`): statuses `[200]`, max **52.7 ms**, mean **32.7 ms**.
- 50 concurrent mixed writes (25 `POST /releases` with `requires` + 25 late `POST /deployments/{id}/scans`): statuses `[200, 201]`, max **58.1 ms**, mean **30.5 ms**.
- Export (3.77 MB): **13.2 ms**; Import: **306.9 ms**.

---

## 4. Paired `world_4` Measurements (`PLANNER=best` vs `PLANNER=start`, `a3c0926`)

Every quarter ran BOTH `PLANNER=start` (reference) and `PLANNER=best` (candidate) on identical seeds and passed full `world_4.audit(w)`. Score = `%` of reference loss removed (`held.quarter_score(best_loss, start_loss)`).

### A. Evaluation Set (16 quarters across all 4 profiles + all 4 `largest(profile)` 180d)

| Variant | Seeds | Mean Score | Worst Score | Losses to Ref | Slowest Req (`best` / `start`) | Evidence |
|---|---:|---:|---:|---:|---:|---|
| `standard_90d` | 41101–41103 | **71.23%** | 70.5% | 0 | 57.0 ms / 58.1 ms | `eval-std-a3c0926.json` |
| `shared_90d` | 41201–41203 | **75.80%** | 73.2% | 0 | 49.7 ms / 80.8 ms | `eval-shared-a3c0926.json` |
| `staggered_90d` | 41301–41303 | **75.50%** | 75.2% | 0 | 179.9 ms / 43.1 ms | `eval-staggered-a3c0926.json` |
| `interrupted_90d` | 41401–41403 | **72.80%** | 70.4% | 0 | 297.7 ms / 121.8 ms | `task-164.log` (raw losses below) |
| `largest_standard_180d` | 41501 | **75.80%** | 75.8% | 0 | 75.8 ms / 172.8 ms | `eval-largest-std-a3c0926.json` |
| `largest_shared_180d` | 41601 | **80.00%** | 80.0% | 0 | 140.7 ms / 149.3 ms | `eval-largest-shared-a3c0926.json` |
| `largest_staggered_180d` | 41701 | **81.20%** | 81.2% | 0 | 135.9 ms / 175.0 ms | `eval-largest-staggered-a3c0926.json` |
| `largest_interrupted_180d` | 41801 | **81.50%** | 81.5% | 0 | 111.4 ms / 129.9 ms | `eval-largest-interrupted-a3c0926.json` |
| **Eval Overall (16 quarters)** | 16 pairs | **75.28%** | **70.4%** | **0** | **297.7 ms** (all < 1 s) | 32/32 `world_4.audit` PASS |

(`interrupted_90d` raw paired losses from `task-164.log`: seed 41401: `448,406,850` vs `115,997,285` = 74.1%; seed 41402: `314,630,251` vs `82,195,643` = 73.9%; seed 41403: `389,451,938` vs `115,241,623` = 70.4%.)

Slowest per-operation latencies across saved eval JSONs (`best`): `POST /advisories` 180.0 ms, `POST /plans` 142.1 ms, `POST /acceptances` 140.7 ms, `GET /deployments/{id}?as_of` 135.9 ms, `POST /releases` 62.6 ms, `POST /_test/reset` 58.4 ms, `GET /deployments/{id}` 57.0 ms, `POST /deployments/{id}/scans` 56.2 ms, `GET /exposures` 52.6 ms, `GET /exposures?as_of&known` 28.2 ms, `GET /summary?as_of&known` 7.9 ms, `POST /advisories/{id}/amendments` 6.4 ms, `POST /advisories/{id}/exploited` 3.5 ms, `POST /advisories/{id}/withdrawal` 2.0 ms.

---

### B. Closed Held-Out Set (opened only after `a3c0926` was final; never tuned on)

| Variant | Seeds | Mean Score | Worst Score | Losses to Ref | Slowest Req (`best` / `start`) | Evidence |
|---|---:|---:|---:|---:|---:|---|
| `held_standard_90d` | 94101–94103 | **74.50%** | 66.5% | 0 | 84.9 ms / 70.1 ms | `held-std-a3c0926.json` |
| `held_shared_90d` | 94201–94203 | **75.77%** | 71.5% | 0 | 55.8 ms / 71.8 ms | `held-shared-a3c0926.json` |
| `held_staggered_90d` | 94301–94303 | **80.73%** | 77.3% | 0 | 33.6 ms / 82.1 ms | `held-staggered-a3c0926.json` |
| `held_interrupted_90d` | 94401–94403 | **77.77%** | 77.0% | 0 | 51.1 ms / 84.0 ms | `held-interrupted-a3c0926.json` |
| `held_largest_standard_180d` | 94501 | **74.40%** | 74.4% | 0 | 100.8 ms / 175.6 ms | `held-largest-std-a3c0926.json` |
| `held_largest_shared_180d` | 94601 | **82.50%** | 82.5% | 0 | 87.2 ms / 167.8 ms | `held-largest-shared-a3c0926.json` |
| `held_largest_staggered_180d` | 94701 | **84.50%** | 84.5% | 0 | 146.6 ms / 287.9 ms | `held-largest-staggered-a3c0926.json` |
| `held_largest_interrupted_180d` | 94801 | **72.50%** | 72.5% | 0 | 161.6 ms / 45.6 ms | `held-largest-interrupted-a3c0926.json` |
| **Held-Out Overall (16 quarters)** | 16 pairs | **77.51%** | **66.5%** | **0** | **161.6 ms** (all < 1 s) | 32/32 `world_4.audit` PASS |

Slowest per-operation latencies across held-out set (`best`): `POST /deployments/{id}/scans` 161.6 ms, `GET /deployments/{id}?as_of` 145.9 ms, `POST /acceptances` 135.0 ms, `POST /_test/reset` 83.1 ms, `POST /plans` 73.9 ms, `GET /deployments/{id}` 51.1 ms, `GET /exposures?as_of&known` 39.5 ms, `GET /exposures` 18.7 ms, `POST /advisories` 9.0 ms, `GET /exposures?as_of` 7.8 ms, `POST /releases` 7.1 ms, `POST /deployments/{id}/changes` 4.6 ms, `GET /summary` 4.5 ms, `GET /summary?as_of&known` 4.3 ms, `POST /advisories/{id}/amendments` 3.2 ms, `POST /advisories/{id}/exploited` 2.4 ms, `POST /advisories/{id}/withdrawal` 1.3 ms.

---

## 5. Findings

**0 blocking findings.** All Stage 1–4 functional, upgrade, persistence, dashboard, latency (including `export` < 1 s at max volume), and paired planner-quality requirements are verified on `a3c0926b11909a84bf9604882e8797c58eddd591`.

**Decision: APPROVE `a3c0926b11909a84bf9604882e8797c58eddd591` as final Stage 4.**
