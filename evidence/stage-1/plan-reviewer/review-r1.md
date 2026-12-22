# Stage 1 Plan Review — r1 Verdict: APPROVE (with 4 implementation guardrails)

Reviewed `/Users/arnoldokoye/Applications/darkfactory/band-work/checks/stage-1/plan/plan.md` against `challenges/exposure/spec/stage-1.md` (§1–§14) and `challenges/exposure/test/world_1.py` / `held.py`.

## Baseline & Tooling Verification
- Host Node: `/Users/arnoldokoye/.nvm/versions/node/v22.16.0/bin/node` (`v22.16.0`).
- Verified `import('node:sqlite')` works unflagged on `v22.16.0` (exposes `DatabaseSync`, `StatementSync`).
- Benchmarked 50 sequential `WAL` + `synchronous=FULL` SQLite commits (1.5 KB payload) on host: **18.3 ms total (0.37 ms avg)**.
- Not yet reproduced: inside-container `node:22.16-alpine` `fsync` latency under 50 concurrent writes (Docker reserved for Code Author during build; must be verified on first candidate).

## Ruling on Decision D1 (§4 + §12)
**CONFIRMED.** Spec §4 stops at the first failing check in exact order: token (`401`) -> caller permission (`403`) -> path IDs (`404`) -> body & `Idempotency-Key` (`422`) -> repeated key (§12) -> `stale_time` (`409`) -> state (`404`/`409`). Therefore 401/403/path-404/422 responses do not reach the key step and must NOT consume an `Idempotency-Key`. Every outcome at or after key lookup (200/201, `409 stale_time`, `404` unknown `team_id` in `POST /tokens`, and all domain `409`s) MUST be durably stored under `(caller, key)` and replayed verbatim.

## Numbered Findings (Non-blocking — apply directly during implementation)

1. **[Medium] Planner Rule 4 on `severity === 0` exposures & preventive target safety**
   - **Requirement:** §1 rules 3–4, §7 (`severity` 0..100).
   - **Evidence:** Plan §8 (`best v1`) scores upgrades by closed weight and uses spare slots for preventive upgrades. An open exposure with `severity === 0` has weight `0` but is still an open exposure; filtering out `score <= 0` would violate Rule 4 when `taken < slots`. Likewise, a preventive upgrade targeting a version inside an existing advisory's range would open a new exposure.
   - **Required correction:** In `src/planner/best.js`, always treat any upgrade closing >= 1 open exposure (even weight `0`) as eligible before leaving slots unused; restrict preventive upgrades to versions covered by zero open advisories (or strictly non-increasing current risk). Keep the Rule 3/4 assertion + `start` fallback in `src/planner/index.js`.
   - **Verification:** Unit tests in `test/planner*.test.js` covering `severity: 0` open exposure with spare slots, and preventive upgrades when a newer release is itself inside an advisory range.

2. **[Low] Signature mismatch for `inside(...)` in `src/versions.js`**
   - **Requirement:** Module contract between Plan Author and Code Author.
   - **Evidence:** Plan §2 lists `inside(parts, ranges)` while Plan §3 lists `inside(version, ranges)` (with `compareVersions(a, b)` taking strings).
   - **Required correction:** Standardize on one exact signature (e.g. `inside(versionStr, ranges)` taking a version string, plus optional `insideParts(parts, ranges)` if needed for hot loops) in `src/versions.js` before `src/state.js` imports it.
   - **Verification:** `test/versions.test.js` tests the exported signature directly, and `state.js` + `planner/*` call the same helper.

3. **[Medium] Pin Node 22 minor `>= 22.13` and verify in-container concurrent write fsync latency**
   - **Requirement:** §2 (runtime self-containment, 50 concurrent requests, 1 s timeout).
   - **Evidence:** `node:sqlite` requires Node `>= 22.13` to run unflagged (verified on host `v22.16.0`; 50 sequential WAL+FULL commits = 18.3 ms on host, unverified inside Linux container VM).
   - **Required correction:** Pin `node:22.16-alpine` (or `>= 22.13`) in `Dockerfile`, and test 50 concurrent write requests inside the container against the 1 s limit (adding micro-batching/group-commit only if container `fsync` approaches 1 s).
   - **Verification:** `docker build` + 50 concurrent POST writes inside isolated container all returning `< 1 s`.

4. **[Medium] Explicit validation & serialization edge cases for `validate.js` / `state.js` / `store.js`**
   - **Requirement:** §1 (exact arithmetic), §2 (data volume != schema cap), §4–§5, §8–§9, §12–§13.
   - **Evidence:** Plan §5 uses `Number.isInteger` (which accepts imprecise values like `1e20`) and omits a few exact edge-case rules.
   - **Required correction:**
     - Use `Number.isSafeInteger` for all integer fields (reject booleans, floats, unsafe ints).
     - `POST /_test/reset`: validate global uniqueness of all tokens across `teams[*].token`, `feed_token`, `scanner_token`, `ops_token`, unique valid IDs, `deployment.team_id` in `teams`, no extra fields; on `422`, change nothing.
     - `POST /tokens`: reject `role: "ops"`, reject both or neither of `role`/`team_id` (incl. `null`), check unknown `team_id` (`404`) before `token_taken` (`409`), never echo `token` in the response.
     - `GET /exposures`: validate `limit` (1..500) and `after` (`<id>/<id>`, both valid IDs) (`422`) before checking `deployment_id` existence/ownership (`404`).
     - Preserve `windows` order as supplied on reset/change; sort `packages` by code-point in all deployment responses; do NOT reject >30 packages/deployment with `422` (§2 volumes are performance targets, not schema caps).
     - Reject duplicate `Idempotency-Key` headers; handle `GET /_test/export` before first reset cleanly; `POST /_test/import` must reject extra envelope fields and validate every replayed event before swapping.
   - **Verification:** Unit + black-box acceptance tests covering each case above.
