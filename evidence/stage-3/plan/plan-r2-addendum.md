# Stage 3 Plan Addendum (r2)

This addendum updates `/Users/arnoldokoye/Applications/darkfactory/band-work/checks/stage-3/plan/plan.md` (r1) to resolve every finding in `/Users/arnoldokoye/Applications/darkfactory/band-work/checks/stage-3/plan-reviewer/review-r1.md`. All unaffected sections of r1 (including fixed signatures in §1 and `requires`/`via` rules in §2) remain in force.

---

## Response to Review-r1 Findings

### Finding 1 — Per-endpoint `as_of` & query-parameter check order (updates §3 and §6)

Each `as_of`-capable `GET` endpoint enforces the following exact check order (preserving Stage 1 §4: token -> role -> path IDs -> query/body -> state, and Stage 3 "Reading the past": `as_of` is `422 validation_failed`, checked after `limit` and `after`):

1. **`GET /deployments/{deployment_id}`**
   - `401 unauthenticated` — bearer token missing or unknown
   - `403 forbidden` — caller role not allowed (`ops`, `team`)
   - `404 not_found` — path `deployment_id` unknown, or `team` caller requesting another team's deployment
   - `422 validation_failed` — query parameters: only `as_of` is allowed; any unknown or duplicate query parameter is `422`; if `as_of` is present, validate syntax (`/^(0|[1-9][0-9]*)$/`, no sign/whitespace/leading zero/empty) and bounds (`as_of_floor <= as_of <= highestDay`, exact BigInt comparison) -> else `422`

2. **`GET /exposures`**
   - `401 unauthenticated` — bearer token missing or unknown
   - `403 forbidden` — caller role not allowed (`ops`, `team`)
   - `422 validation_failed` — query parameters in strict order:
     1. Allowed set `{deployment_id, limit, after, ecosystem, as_of}`; any unknown or duplicate parameter -> `422`
     2. `limit` (integer `1..500`) -> `422`
     3. `after` (`<deployment_id>/<advisory_id>`) -> `422`
     4. `ecosystem` (valid ecosystem) -> `422`
     5. `as_of` (exact decimal integer `/^(0|[1-9][0-9]*)$/`, `as_of_floor <= as_of <= highestDay`) -> `422` (always checked after `limit` and `after`, and **before** query `deployment_id` lookup)
   - `404 not_found` — if query `deployment_id` is present, deployment unknown or outside `team` caller's scope

3. **`GET /summary`**
   - `401 unauthenticated` — bearer token missing or unknown
   - `403 forbidden` — caller role not allowed (`ops` only)
   - `422 validation_failed` — query parameters: only `as_of` is allowed; any unknown or duplicate query parameter is `422`; if `as_of` is present, validate syntax and `as_of_floor <= as_of <= highestDay` -> else `422`

(Non-`as_of` GET routes such as `GET /advisories/{advisory_id}` keep their existing Stage 1/2 behavior.)

**Added §6 verification checks:**
- `GET /deployments/unknown?as_of=bad` -> `404`
- `GET /deployments/<valid>?as_of=bad` -> `422`; `GET /deployments/<valid>?foo=bar` -> `422`; `GET /deployments/<valid>?as_of=0&as_of=0` -> `422`
- `GET /exposures?deployment_id=unknown&as_of=bad` -> `422`
- `GET /exposures?limit=bad&as_of=bad` -> `422`; `GET /exposures?after=bad&as_of=bad` -> `422`
- `GET /summary?foo=bar` -> `422`; `GET /summary?as_of=bad` -> `422`; `GET /summary?as_of=0&as_of=0` -> `422`

---

### Finding 2 — Planner contract for domain pruning, `start` exactness, and set-search solver (updates §5 and §6)

*(Planner files in `src/planner/*` remain owned by Plan Author; this section records Plan Reviewer's required correction verbatim as the Stage 3 planner contract.)*

1. **Sound domain pruning with pre-existing broken requirements:**
   - In the set-search solver (`bundle.js` / `site.js`), domain pruning MUST always treat the unmoved pair `(x = cur[x], y = cur[y])` as **supported**. A requirement `x -> y` constrains a pair only when `x` moved or `y` moved (Rule 3 sentence 3).
   - Packages already upgraded in `upgrades` are pinned at their planned position and cannot move again.
2. **`start` single-upgrade walk exactness:**
   - The `start` single-upgrade pass MUST scan offered newer closing versions in ascending version order to find the oldest closing version that satisfies Rule 3 and the slot budget (accounting for already-paid shared slots), rather than checking only a single precomputed `oldestCloser`.
3. **Optimal set search and distinct exhaustion status:**
   - The set-search solver MUST use iterative deepening by cardinality (for `start`, ties: fewest new slots, then oldest versions) and by new-slot cost (for `best`) with per-depth visited tracking so optimal order is exact.
   - If the step limit is ever reached, the solver MUST return a distinct exhausted status (not silent `null`), so `check.js` never silently treats budget exhaustion as "no set exists" when checking Rule 4.

**Added §6 verification checks:**
- Pre-existing broken pair `(a@1 -> b>=2` with `b@1)` alongside an independent upgrade `c -> 2` (requiring `b>=1`): `c -> 2` is legal and not pruned away.
- Case where `oldestCloser` for an advisory fails Rule 3 while a newer closing release satisfies Rule 3 as a single upgrade: `start` chooses that newer single upgrade.
- Case where an already-paid shared slot reduces a bundle's incremental slot cost so it fits within remaining slots.
- `check.js` distinguishes step-limit exhaustion from proven infeasibility.

---

### Finding 3 — `as_of_floor` persistence, Stage-3 export envelope, mixed-log replay, and `/_test/reset` clearing (updates §4 and §6)

1. **SQLite persistence (`src/store.js`):**
   - Persist `as_of_floor` in the SQLite `meta` table under key `'as_of_floor'` as an exact decimal integer string (`stringifyJsonExact(asOfFloor)`), supporting arbitrary non-negative BigInt days (`>= 0n`, including `> 2^53`). Default to `0n` if the key is absent on a fresh database.
   - On `POST /_test/reset`: inside the same `BEGIN IMMEDIATE ... COMMIT` transaction that clears `log` and writes `meta['reset']`, write `meta['as_of_floor'] = '0'` and set in-memory `asOfFloor = 0n`.
   - On `load()` (server startup / restart): load `meta['reset']`, replay `log` with `{ allowStage2: true, allowStage3: true }`, then read `meta['as_of_floor']` (default `0n` if absent), verify it is an exact non-negative integer `<= state.highestDay`, and set `asOfFloor` on store and state.

2. **`exposure-stage-3-export` v1 envelope schema:**
   - Format string: `'exposure-stage-3-export'`, `version`: `1`.
   - Exact top-level keys: `['format', 'version', 'reset', 'as_of_floor', 'log', 'digest']`.
   - `as_of_floor`: exact non-negative integer (JSON integer token, exact BigInt supported via `parseJsonBufferExact` / `stringifyJsonExact`) satisfying `0n <= as_of_floor <= highestDay`. When `reset === null`, `log` must be `[]` and `as_of_floor` must be `0n`.
   - `digest`: lowercase 64-hex SHA-256 over canonical JSON of `{ format, version, reset, as_of_floor, log }` (`as_of_floor` included in the canonical digest).
   - Stage-1 (`exposure-stage-1-export`) and Stage-2 (`exposure-stage-2-export`) envelopes keep their exact 5-key schema `['format', 'version', 'reset', 'log', 'digest']`. Presence of `as_of_floor` on a Stage-1 or Stage-2 export is rejected with `422 validation_failed`.

3. **Replay flags and floor calculation on `POST /_test/import`:**
   - **Stage-1 export** (`exposure-stage-1-export`): verify 5-key envelope and canonical digest; replay with `{ allowStage2: false, allowStage3: false }`; set persisted `as_of_floor = newState.highestDay`.
   - **Stage-2 export** (`exposure-stage-2-export`): verify 5-key envelope and canonical digest; replay with `{ allowStage2: true, allowStage3: false }` (any `requires` field in a release event is rejected with `422`); set persisted `as_of_floor = newState.highestDay`. (A Stage-2 document that itself imported Stage 1 uses its own `highestDay`.)
   - **Stage-3 export** (`exposure-stage-3-export`): verify 6-key envelope and canonical digest; replay with `{ allowStage2: true, allowStage3: true }` (omitted `requires` on historical Stage-1/2 release entries defaults to `[]`, while stored idempotent replies remain byte-for-byte unchanged); verify `as_of_floor` is a non-negative integer `<= newState.highestDay`, else `422`; set persisted `as_of_floor = doc.as_of_floor`.
   - **Atomicity:** Perform all validation and replay on a fresh `State` instance before touching SQLite. Write `log`, `meta['reset']`, and `meta['as_of_floor']` in a single `BEGIN IMMEDIATE ... COMMIT` transaction. Any failure leaves both disk and memory completely unchanged.

**Added §6 verification checks:**
- Import real Stage-2 export (highest day `D`) -> verify `as_of = D - 1` is `422`, `as_of = D` is `200`, and stored replies are byte-for-byte identical -> post a Stage-3 release with `requires` -> restart server (`load()`) -> verify `as_of = D - 1` is still `422` and `as_of = D` is `200` -> export Stage-3 document (verify `as_of_floor === D` and digest) -> import that Stage-3 export into a clean server -> verify `as_of = D - 1` is still `422` and `as_of = D` is `200` -> call `POST /_test/reset` -> verify `as_of = 0` is `200` (`as_of_floor` cleared to `0`).
- Reject `as_of_floor` on Stage-1/2 exports (`422`), reject `as_of_floor > highestDay` or negative/non-integer on Stage-3 exports (`422`), reject `requires` inside a Stage-2 export (`422`), and verify failed imports mutate nothing.

---

### Finding 4 — Historical `GET /exposures?as_of=d` advisory ordering & filter/pagination coverage (updates §3 and §6)

- When computing `GET /exposures?as_of=d`, iterate deployments in code-unit `deployment_id` order (`sortedDeploymentIds`, or the single filtered `deployment_id`), respecting `team` scoping.
- For each deployment, evaluate its latest snapshot with `day <= d` against all advisories with `published_day <= d` covering its packages, and **sort the deployment's matched exposures by `advisory_id` (code-unit order via `compareStrings`)** before applying:
  1. `ecosystem` filter,
  2. `after` cursor (`(deployment_id, advisory_id) > (afterDep, afterAdv)` in code-unit order), and
  3. `limit` / `has_more` truncation.
- This guarantees identical ordering (`deployment_id`, then `advisory_id`) and identical filter/pagination semantics to live `GET /exposures`.

**Added §6 verification checks:**
- Historical `GET /exposures?as_of=d` combined with `ecosystem`, `after`, `limit`, `deployment_id`, and `has_more` pagination across multiple deployments and advisories added out of `advisory_id` order; verify exact `(deployment_id, advisory_id)` code-unit ordering and page continuity match live `GET /exposures` captured at end of day `d`.

---

### Finding 5 — Dispatched dashboard polish & container write-latency measurement (adds §8)

1. **Operations dashboard polish (`src/dashboard.js`):**
   - Two-column summary cards on narrow/phone viewports (`<= 640px`) with tighter, reduced helper copy so priority risk/overdue numbers stay above the fold.
   - Omit the `"Fleet view closed."` banner when an initial open fails (e.g. invalid token on first attempt); only show a closed state after an already-open session is closed.
   - Collapse/slim the token input panel once the dashboard is opened while keeping token switch/close accessible by keyboard and pointer.
   - Optionally display `via` as supplemental text inside exposure rows without altering or breaking any required DOM elements, accessibility attributes, or data fields.
   - **Checks:** Verify HTML/CSS rules for 2-col mobile summary grid, slim post-open token bar, initial failed-open state (no `"Fleet view closed."`), `via` rendering in exposure rows, and keyboard/contrast/empty/loading/error/stale/full states.

2. **Container write-latency measurement (`PRAGMA synchronous = FULL`):**
   - Inside the Stage-3 Docker container (single Docker job at a time, 8 GB RAM), replay several full-volume quarters back to back on one persistent server instance (including `DELETE` resets between quarters), recording per-write latencies (p50/p95/p99/max) and Node.js GC pause timings (`perf_hooks` `PerformanceObserver` for `'gc'` / timing logs).
   - Preserve `PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;` and verify `kill -9` durability after committed writes. Only keep a write-path optimization if it preserves full `kill -9` durability and demonstrates a measured gain in-container.
   - **Checks:** Save latency + GC + `kill -9` durability evidence under `/Users/arnoldokoye/Applications/darkfactory/band-work/checks/stage-3/code-author/`.
