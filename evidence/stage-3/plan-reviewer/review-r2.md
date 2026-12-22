# Stage 3 Plan Review (r2) — ACCEPT

- **Reviewed:**
  - `/Users/arnoldokoye/Applications/darkfactory/band-work/checks/stage-3/plan/plan.md` (r1)
  - `/Users/arnoldokoye/Applications/darkfactory/band-work/checks/stage-3/plan/plan-r2-addendum.md` (r2 addendum by Code Author)
- **Baseline:** `result/stage-3` at `7aa33c0` (exact copy of accepted `stage-2` at `123b228`)
- **Decision:** **ACCEPT** — all 3 blocking findings and both minor items from `review-r1.md` are resolved cleanly and unambiguously.

## Resolution Verification
1. **Finding 1 (Major — resolved):** Per-endpoint check order is now explicit for `GET /deployments/{deployment_id}` (`401 -> 403 -> path 404 -> query 422`), `GET /exposures` (`401 -> 403 -> query 422 [limit -> after -> ecosystem -> as_of] -> query deployment_id 404`), and `GET /summary` (`401 -> 403 -> query 422`), with distinguishing `404` vs `422` tests added to §6.
2. **Finding 2 (Major — resolved):** Recorded as the Stage 3 planner contract for Plan Author: sound domain pruning with unmoved `(cur[x], cur[y])` always supported and already-planned upgrades pinned; `start` ascending scan over offered closing releases for oldest Rule-3-legal single upgrade (with shared slots); iterative deepening by cardinality (`start`) / new-slot cost (`best`) with distinct budget-exhausted status for `check.js`.
3. **Finding 3 (Medium — resolved):** `as_of_floor` persisted in SQLite `meta['as_of_floor']` as exact decimal integer string, cleared to `0n` atomically on `POST /_test/reset`, included in `exposure-stage-3-export` v1 6-key envelope and canonical digest (rejected on Stage-1/2 exports or if `> highestDay`), with explicit Stage-1/2/3/`load()` replay flags and full round-trip + reset check.
4. **Finding 4 (Minor — resolved):** Historical `GET /exposures?as_of=d` explicitly sorts per-deployment matches by `advisory_id` (code-unit order) before `ecosystem`, `after`, and `limit`/`has_more`.
5. **Finding 5 (Minor — resolved):** Added §8 covering Code Author's dispatched dashboard polish items and in-container back-to-back full-volume write-latency + GC measurement preserving `WAL` + `synchronous=FULL` (`kill -9` durability).
