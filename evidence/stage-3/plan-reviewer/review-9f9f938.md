# Stage 3 Non-Author Review — APPROVE (`9f9f93834f51b825799198293e2e62c3e70b93d8`)

- **Reviewer:** Plan Reviewer (`@aokoye1552/plan-reviewer`, non-author — 0 commits in `7aa33c0..9f9f938`)
- **Candidate Revision:** `9f9f93834f51b825799198293e2e62c3e70b93d8` (`result/stage-3`)
- **Frozen Predecessors Verified:**
  - `9f9f938:stage-1` == `f088560:stage-1` == `e2e3f7c9ed786ca2bdc78c326ed2f5b8ee3b61c3`
  - `9f9f938:stage-2` == `123b228:stage-2` == `e6a4d0c6b45af892771970a22bae62d521eab82e`
  - `stage-3/src/versions.js` byte-for-byte identical to `stage-2/src/versions.js`
- **Verdict:** **APPROVE**

## 1. Cap Finding (`review-4a9aaec-notes.md`), `exhaustion-r2.mjs`, and Open-Corner Ruling

- **Cap finding cleared:**
  - `checks/stage-3/plan/exhaustion-r2.mjs` tests the exact same contract as `checks/stage-3/code-reviewer/check_search_exhaustion.mjs`: same 2-package fixture (`plain/libz` + `plain/api`, 2 slots), same pre-assertion proving the real solver finds the closing set (`/free slot/`), updated solely from `4a9aaec`'s removed `catalog.steps` / `null` injection to `9f9f938`'s actual exhaustion signal (`catalog.inconclusive = true`, return `INCONCLUSIVE`). Command exited `0`.
  - Independently verified **without monkey-patching `smallestSet`** (setting `WORK.* = -1` directly):
    - `smallestSet` returns `INCONCLUSIVE` and sets `catalog.inconclusive = true`; `planProblem(input, [], cat)` returns `UNPROVEN` (`a free slot, and whether it could close an exposure is not settled`), never `null`.
    - Both `best` and `start` recover missed sets returned via `catalog.missed` (up to 3 rounds), and otherwise `spare.js` (`useAllSlots`) fills remaining slots with Rule-3-legal upgrades so Rule 4 holds without needing an UNSAT proof.
    - When `choose/fill/check/spare` all exhaust with no lawful filler, `makePlan` returns a Rule-3-legal plan and logs `UNPROVEN` to stderr (`REAL_EXHAUSTION_CHECKS=PASS`).
  - Plan contract update recorded in `checks/stage-3/plan/plan.md` §5 (`r3, as built at 9f9f938`).
- **Ruling on open corner (`checks/stage-3/plan/planner-results.md`, last section):** **ACCEPTABLE (non-blocking).**
  - Deciding existence of a Rule-3-legal multi-package upgrade set under arbitrary dependency ranges is NP-complete (finite-domain CSP), so work-bounded search is required to respect the 1 s request budget.
  - `9f9f938` fixes the silent false-certification bug (`INCONCLUSIVE` -> `UNPROVEN`), repairs missed sets (`catalog.missed`), and settles free slots via `spare.js`.
  - The remaining open corner (inconclusive search AND insufficient lawful upgrades fleet-wide to fill `slots`) leaves a Rule-3-legal plan, explicitly logs `UNPROVEN`, occurred `0` times across all audited `world_3` quarters (both `best` and `start`), and appeared only on synthetic adversarial random-range graphs.

## 2. Gate, Conformance, Closure, Dashboard, and `RUN.md` Clean Start

| Check | Command / Scope | Exit | Raw Result | Evidence |
|---|---|---:|---|---|
| Shipped isolated gate | `PYTHONPATH=.../starfield-buildathon-2026 .../python -m harness run --track exposure --repo .../result --stage 3 --mode isolated --out .../gate-9f9f938` | `0` | Stage 1: 8/8, Stage 2: 12/12, Stage 3: 6/6, `highest_contiguous: 3`, `claimed_stage: "3"` | `checks/stage-3/plan-reviewer/gate-9f9f938/report.json` |
| Unit tests (quiet host) | `node --no-warnings --test result/stage-3/test/*.test.js` | `0` | 73/73 pass in 4.31 s (`Stage 3 volume`: 699.9 ms) | — |
| Exhaustion repros | `node --no-warnings checks/stage-3/plan/exhaustion-r2.mjs result/stage-3` + non-patched `WORK=-1` check | `0` | `EXHAUSTION_R2_EXIT=0`, `REAL_EXHAUSTION_CHECKS=PASS` | — |
| Container acceptance (2 vCPU, 3 GiB) | `review_run3.py 9f9f938... --out .../pr-9f9f938-acceptance --only acceptance` | `0` | 9/9 groups PASS (26.3 s): `requirements`, `via`, `history`, `exact_history`, `migration1` (frozen S1), `migration2` (frozen S2), `dense_volume`, `cyclic_volume`, `varied_volume` | `checks/stage-3/code-reviewer/pr-9f9f938-acceptance/acceptance.log` |
| Container closure (2 vCPU, 3 GiB) | `review_run3.py 9f9f938... --out .../pr-9f9f938-closure --only closure` | `0` | `best` (1.7 s) & `start` (1.2 s) PASS: 3 specified dependency scenarios + 24 exhaustive small fleets + literal starting policy | `checks/stage-3/code-reviewer/pr-9f9f938-closure/closure-{best,start}.log` |
| Container dashboard (Chromium) | `review_run3.py 9f9f938... --out .../pr-9f9f938-browser --only browser` | `0` | narrow `390/390` & wide `1440/1440` PASS (8.5 s); 0 external URLs; mobile 2-col KPIs, slim open topbar, no `"Fleet view closed."` on first failed open, `via` text verified | `checks/stage-3/code-reviewer/pr-9f9f938-browser/dashboard.log` |
| Plan Reviewer brute-force suite | `run_peer_s3.py 9f9f938... --out .../pr-9f9f938-peer --fix-stale-fixture-assumptions` | `0` | 9/9 PASS (35 `best` + 35 `start` brute-force plans, real S1/S2 fixtures, 180k dense cyclic plan 0.294–0.310 s, `as_of` reads 0.002–0.029 s) | `checks/stage-3/code-reviewer/pr-9f9f938-peer/report.json` |
| `RUN.md` clean start + `SIGKILL` | Detached `git archive 9f9f938... stage-3` -> `docker build` -> `docker run --cpus 2 --memory 3g` -> `/health`, `/dashboard`, `docker kill -s KILL` -> `docker start` | `0` | `BUILD_EXIT=0`, `HEALTH={"status":"ok"}`, `DASHBOARD 200 (29,456 B)`, `KILL_EXIT=137`, post-kill `/summary` preserved | `checks/stage-3/plan-reviewer/runmd-and-rand-9f9f938/` |

## 3. Full-Volume Container Latency (2 vCPU / 3 GiB)

### HTTP end-to-end (`acceptance3.py`, 180,000 exposures)
- **Dense (non-cyclic):** no-set 29 slots `0.993 s`; set 30 slots `0.513 s` (330 upgrades); 1,000-slot plan `0.886 s` (9,000 upgrades); 50-way durable writes max `0.071 s`; 50-way historical reads max `0.583 s`.
- **Cyclic:** no-set 29 slots `0.843 s`; set 30 slots `0.475 s` (270 upgrades); 1,000-slot plan `0.585 s` (9,000 upgrades); 50-way durable writes max `0.033 s`; 50-way historical reads max `0.286 s`.
- **Cyclic with varied ranges:** 1,000-slot plan `0.816 s` (9,000 upgrades); 50-way durable writes max `0.036 s`; 50-way historical reads max `0.295 s`.

### Direct planner `e2e.mjs` inside container (`SLOTS=18,1000`, 180,000 exposures, 10 cyclic reqs/release)
Log: `checks/stage-3/plan-reviewer/runmd-and-rand-9f9f938/container-e2e.log`
- `wren rand`: `best` warm `895 ms` (18 slots; cold JIT `1,422 ms`), `818–917 ms` (1,000 slots); `start` `1,009–1,176 ms` (`n 0`, `UNPROVEN`).
- `plain rand`: `best` warm `912 ms` (18 slots; cold JIT `1,317 ms`), `900–935 ms` (1,000 slots); `start` `947–1,176 ms` (`n 0`, `UNPROVEN`).
- `wren near`: `best` warm `522 ms` (18 slots; cold `1,092 ms`), `890–958 ms` (1,000 slots); `start` `679–913 ms` (`null`).
- `wren lock`: `best` warm `555 ms` (18 slots; cold `1,186 ms`), `689–868 ms` (1,000 slots); `start` `682–1,003 ms` (`null`).
- `wren up`: `best` warm `370 ms` (18 slots; cold `788 ms`), `917 ms` (1,000 slots; cold `1,350 ms`); `start` `703–859 ms` (`null`).
- (`mixed rand` threw inside `e2e.mjs`'s generator because `(i + r*4) % 30` wraps across ecosystems when `30 % 4 != 0`; not a candidate defect.)
- **Non-blocking caveat:** All warm `best` runs and all HTTP 180k-exposure requests stayed `< 1.0 s`, though headroom on synthetic `rand` (`895–935 ms`) and dense 29-slot HTTP (`993 ms`) is tight, and cold-JIT first calls or `start` on `rand` reach `1.01–1.42 s`.

## 4. Paired Scores (`PLANNER=best` vs `PLANNER=start`, `world_3`)

### Container 1-seed-per-profile spot-check (2 vCPU / 3 GiB, seed `51001`, 90d)
Evidence: `checks/stage-3/code-reviewer/pr-9f9f938-score-spot/comparison.json`
- `standard`: `best` `61,641,780` vs `start` `270,705,239` -> **77.2** (`audited: true`; slowest HTTP `best 0.055 s`, `start 0.117 s`)
- `shared`: `best` `59,093,248` vs `start` `347,401,027` -> **83.0** (`audited: true`; slowest HTTP `best 0.049 s`, `start 0.079 s`)
- `staggered`: `best` `51,928,677` vs `start` `325,943,805` -> **84.1** (`audited: true`; slowest HTTP `best 0.047 s`, `start 0.025 s`)
- **Spot-check mean:** **81.4**, worst **77.2**, **0 losses to reference**.

### Closed held-out set (90d across all 3 profiles, 9 fresh seeds never tuned on)
Evidence: `checks/stage-3/plan-reviewer/held-out-90d-9f9f938.json`
- `held_standard_90d` (93101–93103): mean **70.53**, worst **65.0** (78.6, 68.0, 65.0), **0 losses**, all `audited: true`
- `held_shared_90d` (93201–93203): mean **76.43**, worst **72.8** (72.8, 81.8, 74.7), **0 losses**, all `audited: true`
- `held_staggered_90d` (93301–93303): mean **79.97**, worst **78.9** (78.9, 81.1, 79.9), **0 losses**, all `audited: true`
- **Overall closed held-out 90d mean:** **75.64**, worst **65.0**, **0/9 losses to reference**.
- **Slowest per-op HTTP (`best` across 9 held-out quarters):** `POST /deployments/{id}/scans` `0.0722 s`, `GET /deployments/{id}?as_of` `0.0656 s`, `GET /exposures` `0.0483 s`, `POST /plans` `0.0342 s`, `GET /summary?as_of` `0.0038 s`, `GET /exposures?as_of` `0.0035 s`.
- **50-way concurrent load on `largest("shared")`:** mixed `as_of`+live reads max `0.0551 s` (all 200); `POST /releases` with `requires` max `0.0366 s` (all 201); 3.38 MB export/import roundtrip `0.2395 s` / `0.3360 s`.
- *(Note: the combined 90d + 180d `largest` held-out run hit the 600 s tool command timeout during `best` after completing `start`; 90d held-out completed cleanly in full above, while 180d `largest` held-out was not finished before the 05:00 cutoff.)*
