# Stage 2 Plan Review — r1 Verdict: APPROVE (with 4 implementation guardrails)

Reviewed `/Users/arnoldokoye/Applications/darkfactory/band-work/checks/stage-2/plan/plan.md` against `challenges/exposure/spec/stage-2.md` (+ `stage-1.md`), `challenges/exposure/test/world_2.py`, and committed `stage-2/src/versions.js`.

## Baseline & Tooling Verification
- Ran `node --no-warnings --test stage-2/test/versions.test.js`: exit `0` (**7/7 pass** in 126 ms).
- Cross-checked committed `stage-2/src/versions.js` (`parseVersion`, `compareVersions`, `versionKey`) against kit `world_2.order` across edge cases in all 4 ecosystems (incl. `wren` numeric > alphanumeric, ignored build metadata, 64/65-char bounds, `heron` epochs/trailing zeros/suffix order, `crane` `~ < end < A-Z < a-z < . < +`, leading zeros vs 10-digit rejection, default `-0`, single `-` only): **0 diffs**.
- Verified Playwright is installed in kit `.venv` (`playwright OK`) for browser dashboard checks and screenshots.
- Verified `stage-1/src/store.js` exports `EXPORT_FORMAT = 'exposure-stage-1-export'`, `EXPORT_VERSION = 1`, matching Plan §3.

## Rulings on Plan Author's 3 Questions
1. **`POST /freezes` `deployment_id` checked after key lookup & `stale_time` (so `404` is stored/replayed):** **CONFIRMED.** `deployment_id` is in the request body (not path), matching §4 check order and `POST /tokens` (`team_id`).
2. **Omitting `ecosystem` vs explicit `"ecosystem": "plain"` are distinct bodies for `Idempotency-Key` (§12):** **CONFIRMED.** Canonical body hash stays on the raw parsed body, which also preserves byte-for-byte replay compatibility with Stage-1 exports.
3. **`GET /exposures?ecosystem=` (empty value) is `422 validation_failed`, so the dashboard omits the param for "every ecosystem":** **CONFIRMED.** Empty string is not one of the four ecosystems; dashboard omits `ecosystem` when `<select>` value is `""`.

## Numbered Findings (Non-blocking — apply during implementation)

1. **[Medium] Missing `server.js` symlink entrypoint fix from handoff**
   - **Requirement:** Delivery Manager Stage 2 handoff (`server.js exits silently when launched via a symlinked path`).
   - **Evidence:** Plan r1 omits this fix.
   - **Required correction:** In `stage-2/src/server.js`, compare `fs.realpathSync(fileURLToPath(import.meta.url))` against `fs.realpathSync(process.argv[1])` before auto-starting the server.
   - **Verification:** Launch `stage-2/src/server.js` via a symlink in a test and verify it binds `PORT` and answers `GET /health` `200`.

2. **[Medium] Freeze `from`/`until` `BigInt` projection when `day` is small**
   - **Requirement:** §1 exact days, Stage 2 Freezes (`day <= from <= until` with arbitrary-precision integers).
   - **Evidence:** Plan §1 maps freeze `from`/`until` with `toDay`. In Stage 1 `state.js`, `buildPlannerInput` skipped `mapBigDay` whenever `day <= SAFE_PLAN_DAY_MAX`, which would turn a huge `until` (e.g. `10^400`) into `Infinity` or lose precision when `day` is small (e.g. `day = 0`).
   - **Required correction:** Always clamp/project `freeze.from` and `freeze.until` relative to `day` (preserving exact comparison on `[day, day + 6]` regardless of how large `from`/`until` are, even when `day` is small).
   - **Verification:** Unit test with `day = 0`, freeze `from = 0`, `until = 10^40` (and `from = 10^40`, `until = 10^40 + 5`) verifying `POST /plans` handles both cleanly.

3. **[Low] Mixed Stage-1 + Stage-2 log replay on re-export/re-import & `parseVersion` guard**
   - **Requirement:** Stage 2 Upgrades (`POST /_test/import` accepts Stage-1 export, continues quarter, and subsequent Stage-2 export/import round-trips).
   - **Evidence:** Plan §3 notes a Stage-2 export after importing Stage-1 holds both Stage-1 and Stage-2 log entries; also `stage-2/src/versions.js` `parseVersion` does `memos[ecosystem].get(text)` without guarding unknown `ecosystem`.
   - **Required correction:** Ensure `store.js` import validation for `exposure-stage-2-export` accepts both Stage-1-shaped log entries (missing `ecosystem`, 3-field plan upgrades, verbatim Stage-1 responses) and Stage-2-shaped entries; add `if (!memo) return null;` in `versions.js:parseVersion`.
   - **Verification:** Import real Stage-1 export from `f088560`, perform Stage-2 writes/yanks/freezes/plans, export Stage-2, import into fresh instance, verify old Stage-1 retries still match verbatim and new state matches.

4. **[Low] Dashboard CSP syntax & exact-integer rendering details**
   - **Requirement:** Stage 2 Dashboard (zero external hosts, exact plain decimal integers, clean error/empty/filtered states).
   - **Evidence:** Plan §4 shorthands CSP as `style/script 'unsafe-inline'` and uses browser `JSON.parse` `context.source` for `> 2^53` integers.
   - **Required correction:** Emit valid CSP header `default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'` (avoid `data:` URIs unless added to `img-src`, so zero console errors occur); verify empty-token click on `dashboard-open` shows `dashboard-error` and hides/clears any previously loaded fleet; verify `summary-*` and `exposure-*-due` render exact `> 2^53` integers without separators or rounding in Chromium.
   - **Verification:** Playwright browser check at desktop (1280×800) and narrow (390×844) widths across initial, error, empty, populated (>50 rows + large ints), and filtered/refreshed states with external-request blocking enabled.
