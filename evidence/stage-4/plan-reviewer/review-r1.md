# Stage 4 Plan Review (r1)

- **Plan reviewed:** `checks/stage-4/plan/plan.md` (r1)
- **Baseline verified:** `result/stage-4` at `82d75fb` (exact copy of accepted `stage-3` at `9f9f938`, tree `ffcfbef6b12a7ccb0cbea316e4241978bc82a02c`)
- **Specs checked:** Stage 1 (`s1-msg1.md`, `s1-msg2.md`), Stage 2 (`s2.md`), Stage 3 (`s3.md`), Stage 4 (`stage-4.md`)
- **Decision:** **ACCEPT** (0 blocking findings; 4 non-blocking implementation reminders)

## Verification of the Five Key Decisions

1. **`known = K` equivalence (Section 3) — Verified exact:**
   Let $P(K)$ be the prefix of accepted requests strictly before the first accepted request with `day > K`. Equivalently, $r \in P(K) \iff \text{highest\_day\_after}(r) \le K$. Every endpoint other than `POST /deployments/{id}/scans` enforces `day >= highestDay` (`409 stale_time`), so every non-scan request outside $P(K)$ has `day > K >= as_of`:
   - `releases`, `yanks`, `freezes`, `tokens`, `plans`: cannot affect `/exposures` or `/summary` at `as_of <= K` (scans in $P(K)$ can only reference releases already accepted in $P(K)$).
   - `advisories`, `amendments`, `withdrawal`, `changes`, `acceptances`: all dated `day > K >= as_of`, so excluded by `<= as_of` (and withdrawals have `closed_day > as_of`).
   - `exploited`: `flag_day = day > K`, so filtering by `flag_day <= K` exactly excludes late `since` flags outside $P(K)$.
   - `scans`: filtering by `heard = max(live_day, day) <= K` exactly excludes scans outside $P(K)$.
   Caching only for `K < live_day` is also sound because no future request can ever have `heard <= K` once `live_day > K`.

2. **Moment-ordered episode model & late-scan rebuilds (Section 2) — Verified exact:**
   Ordering moments by `(day, seq)` and rebuilding a deployment's episodes whenever `day < live_day` covers both late scans earlier than an existing scan AND late scans earlier than a later advisory publication/amendment/withdrawal. Because a closed-and-reopened episode on the same day produces `{ opened_day: o1, closed_day: d }` followed by `{ opened_day: d, closed_day: c2 }` with $o_2 \ge c_1$, at most one episode per `(dep, adv)` can satisfy `opened_day <= d && (closed_day === null || closed_day > d)`. Dynamic `fix_by = opened_day + slaDays(severity_on_d)` satisfies restated Rule 5 both live and historically.

3. **`409` precedence on `POST /advisories/{id}/exploited` (Section 4) — Verified:**
   `withdrawn` -> `already_exploited` -> `before_publication` matches Stage 4 ("Amending, withdrawing or flagging (§7) a withdrawn advisory is `409 withdrawn`") and preserves Stage 1–3 precedence for `already_exploited`.

4. **Import floors for Stage 1/2/3/4 (Section 5) — Verified:**
   Stage 3 (`as_of_floor` preserved, `known_floor = late_floor = highest_day`), Stage 1/2 (`as_of_floor = known_floor = late_floor = highest_day`), and Stage 4 (`as_of_floor` and `known_floor` preserved) compose transitively and match Stage 4 "Upgrades". Replay of a Stage-4 log enforces `day >= live_day - 14 && day >= known_floor` for late scans (no pre-import entry is late).

5. **Separate settings and scan histories (Section 2) — Verified necessary and exact:**
   Prevents late scans from overwriting or carrying later `criticality`/`windows` changes and vice versa.

## Non-Blocking Implementation Reminders (no plan revision needed)

1. **Dashboard Stage-2 contract (`s2.md`):** When adding accepted/withdrawn/amended indicators to `GET /dashboard`, keep `data-testid="exposure-{dep}/{adv}-state"` strictly `exploited` / `overdue` / `open` and `exposure-{dep}/{adv}-due` a plain decimal integer; put any `accepted` badge in a separate element.
2. **Stage-4 floor invariants & cache clearing:** Validate `0 <= as_of_floor <= known_floor <= highestDay` on Stage-4 `POST /_test/import` and `Store.load()`, persist both floors in SQLite `meta`, and clear any bounded `known`-view cache on `POST /_test/reset` and `POST /_test/import`.
3. **Amendment ecosystem validation:** Because Step 3 (`404` unknown `advisory_id`) runs before Step 4 (`422` body), pass `adv.ecosystem` into `validateAmendmentBody` for `ranges`.
4. **Stage-4 record fields & late scan responses:** New Stage-4 `POST /advisories` responses must include `amended_day: null, withdrawn_day: null` (while imported Stage-1/2/3 idempotent replays remain verbatim); `POST /deployments/{id}/scans` must return the deployment's *current* latest-moment `packages` and `last_scan_day` (and current `criticality`/`windows`), not blindly the late scan's payload.
