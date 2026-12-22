# Stage 3 Plan Review (r1) — RETURN

- **Reviewed:** `/Users/arnoldokoye/Applications/darkfactory/band-work/checks/stage-3/plan/plan.md` (r1)
- **Baseline verified:** `result/stage-3` at `7aa33c0` (exact copy of accepted `stage-2` at `123b228`)
- **Decision:** **RETURN** (3 blocking findings, 2 minor items to fold into r2; quick 1-round turnaround)

## Answers to Plan Author's 3 Specific Questions
1. **`via` following broken requirements when the required package runs:** **Confirmed correct.** Matches Stage 3 spec ("requires" vs "holds") and `world_3.py:tops()`.
2. **`as_of` floor surviving restart and Stage-3 export/import:** **Confirmed required** — needs explicit `meta` + export envelope schema + `/_test/reset` clearing (Finding #3).
3. **`bundle.js` exactness + step limit:** Pragmatic if budget never trips on <=30-package deployments and budget exhaustion is never silently treated as "no set exists" by `check.js`; however, domain pruning must special-case unmoved pairs (Finding #2).

## Numbered Findings

### 1. [Major — Blocking] Ambiguous / inverted `as_of` check order on `GET /exposures` vs `GET /deployments/{id}`
- **Requirement:** Stage 3 "Reading the past" (`as_of` is `422 validation_failed`, checked after `limit` and `after`) + Stage 1 §4 (token -> role -> path IDs -> body/query -> state).
- **Evidence:** Plan r1 §3 states `"The existing order of deployment_id and ecosystem stays; as_of comes last"`, and §6 lists `"unknown deployment + bad as_of 404"` without naming the endpoint. In baseline `stage-3/src/server.js` (lines 562-590), `GET /exposures` validates query params (`limit`, `after`, `ecosystem` -> `422`) *before* looking up query `deployment_id` (`404`), whereas `GET /deployments/{id}` validates path `deployment_id` (`404`) before query params. Putting `as_of` after `deployment_id` on `GET /exposures` would return `404` instead of `422`. Also `GET /summary` and `GET /deployments/{id}` currently do not inspect `searchParams` at all.
- **Required correction:** Explicitly state per-endpoint check order:
  - `GET /deployments/{deployment_id}`: token (`401`) -> role (`403`) -> path `deployment_id` / team scope (`404`) -> query params (`as_of`, unknown/duplicate -> `422`).
  - `GET /exposures`: token (`401`) -> role (`403`) -> query params (`limit`, `after`, `ecosystem`, `as_of`, unknown/duplicate -> `422`, with `as_of` checked after `limit` and `after`) -> query `deployment_id` / team scope (`404`).
  - `GET /summary`: token (`401`) -> role (`403`) -> query params (`as_of`, unknown/duplicate -> `422`).
- **Verification:** Add both `GET /deployments/unknown?as_of=bad` -> `404` and `GET /exposures?deployment_id=unknown&as_of=bad` -> `422` (plus unknown query param on `/summary` and `/deployments/{id}` -> `422`) to §6.

### 2. [Major — Blocking] `bundle.js` domain pruning soundness on pre-existing broken requirements & `start` single-upgrade / min-cardinality guarantees
- **Requirement:** Stage 3 "Plans" (Rule 3 third sentence: only requirements *of* or *on* an upgraded package must hold; Rule 4: exact set existence including already-paid shared slots) and "A starting policy" (oldest closing version *that Rule 3 allows*; fewest upgrades for set step).
- **Evidence:**
  1. Plan r1 §5 says *"Domains are pruned first (positions with no support are dropped until nothing changes)"*. Standard arc-consistency pruning across all running packages would drop an unmoved package's current version when two unmoved packages already have a broken requirement, falsely ruling out legal upgrades of a third package (e.g. `a@1 -> b>=2` already broken on `b@1`, while `c -> 2` requires `b>=1` and only moves `c`).
  2. Baseline `stage-3/src/planner/start.js` (line 25) precomputes only one `oldestCloser` per `(advisory, from)`. If `oldestCloser` fails Rule 3 while a newer closing version satisfies Rule 3 as a single upgrade, reusing that precomputation would skip it.
  3. Plain DFS + `seen` cannot guarantee `"fewest upgrades"` for `start`, and silently returning `null` on step-limit exhaustion would let `check.js` miss Rule 4 violations.
- **Required correction:** Specify in §5:
  - Domain pruning treats `(x = cur[x], y = cur[y])` as **always supported** (a requirement `x -> y` only constrains pairs where `x` moved or `y` moved); packages already upgraded in `upgrades` are pinned at their planned position and cannot move again.
  - `start` single-upgrade walk checks offered newer closing versions in ascending order for the oldest one satisfying Rule 3 (and slot budget including already-paid shared slots), not only a single precomputed `oldestCloser`.
  - `bundle.js` uses iterative deepening by cardinality (for `start`) / by new-slot cost (for `best`) with per-depth visited tracking so optimal order is exact; return a distinct status if the step limit is ever hit (so `check.js` never silently treats exhaustion as "no set exists").
- **Verification:** Extend §6 exactness/rule-3 checks to include a pre-existing broken pair alongside an independent upgrade, a case where `oldestCloser` fails Rule 3 while a newer release passes, and a case where an already-paid shared slot reduces a bundle's incremental cost to fit in remaining slots.

### 3. [Medium — Blocking] `as_of_floor` persistence, Stage-3 export envelope schema, mixed-log replay, and `/_test/reset` clearing
- **Requirement:** Stage 3 "Upgrades" (`as_of >= imported highest day` after Stage-2/Stage-1 import) + Stage 1 §13 state transfer & restart durability.
- **Evidence:** Plan r1 §4 states `floor` must survive restart and Stage-3 export/import, but leaves unspecified where it is persisted in SQLite, how it appears in `exposure-stage-3-export`, how mixed Stage-1/2/3 logs replay on restart/import, and that `POST /_test/reset` resets `floor` to `0n`.
- **Required correction:** Specify in §4:
  - Persist `as_of_floor` in SQLite `meta` table; reset to `0n` on `POST /_test/reset`.
  - Include `as_of_floor` (exact non-negative integer `<= highestDay`) in `exposure-stage-3-export` v1 envelope covered by the canonical digest (reject on Stage-1/2 exports or if `> highestDay` / invalid).
  - Replay flags: Stage-1 import (`allowStage2: false, allowStage3: false`), Stage-2 import (`allowStage2: true, allowStage3: false` — rejects `requires` in release events), Stage-3 import & `load()` restart (`allowStage2: true, allowStage3: true`, omitted `requires` -> `[]`).
- **Verification:** Test Stage-2 import (`floor = D`), Stage-3 release with `requires`, restart (`load()`), Stage-3 export -> import (verify `as_of = D - 1` is still `422` and `as_of = D` is `200`), then `POST /_test/reset` (verify `as_of = 0` is `200`).

### 4. [Minor — Non-blocking] Historical `GET /exposures?as_of=d` advisory ordering & filter/pagination coverage
- **Requirement:** Stage 1 §9 (`deployment_id` then `advisory_id` order) + Stage 3 "Reading the past" (every other query parameter applies as without `as_of`).
- **Evidence:** Plan r1 §3 computes `as_of` exposures per deployment from `packages` -> `advisoriesByPackage`, which does not naturally emit `advisory_id` order.
- **Required correction:** Explicitly note sorting per-deployment historical exposures by `advisory_id` (code-unit order) before applying `after`, `ecosystem`, and `limit`/`has_more`.
- **Verification:** Add `as_of` combined with `ecosystem`, `after`, and `limit` pagination to §6.

### 5. [Minor — Non-blocking] Include Code Author's dispatched dashboard polish & container write-latency checks
- **Requirement:** Delivery Manager Stage 3 dispatch items (a) dashboard polish (2-col mobile summary cards with reduced help text, no "Fleet view closed." on first failed open, slim token panel after open, optional `via` row text) and (b) container write-latency measurement at full volume preserving `kill -9` durability.
- **Required correction:** Add a brief bullet in `plan.md` covering those two deliverables and their checks so the plan reflects the complete Stage 3 brief.
