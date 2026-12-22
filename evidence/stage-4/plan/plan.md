# Stage 4 plan (r1)

Baseline: stage-4/ at 82d75fb. Same stack, check order and log-and-replay store. Stage 1-3 plans and findings still hold where the spec does not change them. "Live day" = highest accepted day.

## 1. Signatures (fixed now)
`src/versions.js` unchanged. `makePlan(input)` keeps its input, with these changes:
```js
advisories: withdrawn ones LEFT OUT; the rest with their CURRENT ranges and severity
exposures:  Map(dep -> Map(adv -> { opened_day, fix_by, accepted_until }))   // accepted_until: day | null, for the plan's day
plans:      Map(day -> { day, slots, upgrades })     // upgrades as answered
reports:    Map(dep -> [{ day, heard, packages }])   // its scans ordered by (day, accepted); packages as in deployments
```
`accepted_until` is projected like a freeze's end (`clampDayAround`), other days as now. `reports`, `upgrades` and `accepted_until` may be missing: then nothing is known or accepted. In the huge-day projection leave out `upgrades` and `reports`.

## 2. Facts to keep (Code Author)
Every accepted request gets a rising `seq` (its log position). A **moment** is `(day, seq)`.
- **Scan:** `{ day, seq, heard, packages, via }`, per deployment, sorted by moment. `heard` = the live day right after it was accepted, `max(live day, day)`.
- **Settings** (criticality, windows): own history by day, apart from scans. A late scan must not carry old settings along, nor the other way round.
- **Advisory:** revisions `[{ day, seq, ranges, severity }]` starting with the publication; `withdrawn` moment or null; `exploited_day` (= `since` or the flag's day) and `flag_day`.
- **Acceptances:** per (deployment, advisory), `[{ from, until }]`. They belong to the pair, so they survive a closing and reopening.
- **Episodes:** per deployment `[{ advisory_id, opened_day, closed_day | null }]`, replacing `exposureOpenings`.

**What runs / covers at a moment.** Runs: the last scan up to it (nothing before the first). Covers: the last revision up to it; nothing before publication or from the withdrawal on.
**Episodes** come from walking the moments in order (scans, publications, amendments, withdrawal): open one when cover starts, close it when it stops. A new version or amended range that is still covered does not interrupt it. Closed and reopened on day 5 = the first has `closed_day` 5, the second `opened_day` 5.
- Requests in order: update episodes as today, only for what the scan or the advisory touches. An amendment or withdrawal touches every deployment running the package.
- Late scan (day below the deployment's last scan, **or any scan or advisory moment already lies after it**): rebuild that deployment's episodes from its facts. Simplest rule: rebuild whenever `day < live day`. Between two scans look only at packages whose version changed, and keep `inside` results per (version, revision).

## 3. Reading day `d` (Code Author)
One function for the live answer (`d` = live day), `as_of` and `known`:
- open: `opened_day <= d` and (`closed_day` null or `> d`); at most one episode per pair passes.
- version, `via`, packages: last scan with `day <= d`. `last_scan_day`: highest scan day `<= d`, else null. criticality, windows: last setting `<= d`.
- severity: last revision with `day <= d`; `fix_by = opened_day + days(severity)`. A new severity moves `fix_by` of open exposures, both ways.
- `exploited`: `exploited_day <= d` (so a late flag changes earlier days as known now).
- `accepted_until`: highest `until` with `from <= d <= until`, else null. `overdue`: `d > fix_by` and not accepted. Summary: accepted ones count in `open_exposures` and `exploited_open`, not in `overdue`; their weight is 0.
- The advisory record always shows the current values, `amended_day`, `withdrawn_day`.

**`known` = K.** Only two kinds of fact with an effect on a day `<= K` can arrive after K: late scans and flags with `since`. All else is dated in order. So the view at K is the same function with
- scans having `heard <= K` only, and
- a flag only when `flag_day <= K`.

This equals "accepted before the first request with a day greater than K": a request came before that one exactly when the live day after it was `<= K`. Deployments without a scan heard after K use their normal episodes; for the others walk their moments with the reduced scan list. For K below the live day that result never changes, so it may be cached (bounded).
**Checks:** `as_of` first, then `known`: same integer syntax, `as_of <= known <= live day`, and `>= known_floor`; without `as_of` 422. Only on `/exposures` and `/summary`.
Pages of one read must not recompute the whole view each time: worst case is 300 deployments with 600 exposures each. Target: any page under 0.3 s on the Mac.

## 4. New and changed requests (Code Author)
Check order as in §4: token, role, path id, key and body, idempotency, stale, state.
- **Amendment** (feed): exactly `day` plus one or both of `ranges`, `severity`, each as in §7, versions of the advisory's own ecosystem; `null`, neither, or another field is 422. Unknown id 404. Withdrawn 409 `withdrawn`. `amended_day` = its day.
- **Withdrawal** (feed): exactly `day`. A second one is 409 `withdrawn`.
- **Exploited:** optional `since`, integer 0..`day`, else 422 (`null` too). Then in this order: 409 `withdrawn`, `already_exploited`, `before_publication`. The spec does not order the last two; this keeps the existing answer first.
- **Acceptance** (team, ops; others 403): 422 for a bad body or `until < day`; stale; 404 for an unknown or foreign deployment; 409 `not_exposed` unless an episode is open now. A second, overlapping acceptance is fine. Response has `from`, not `day`.
- **Scan:** stale when `day < live day - 14` or (`day < live day` and `day < late_floor`). Never lowers the live day. The answer and `GET /deployments/{id}` show what the deployment runs now (last scan by moment), which after a late scan need not be the scan just sent. A scan of the same day accepted later wins, also when it arrives late.
- `unknown_release` stays as is: the release must be known to the service, whatever its day.
- **Failed upgrades:** nothing to do in the service; a plan never changes what a deployment runs.
- Replies are stored and repeated as before. Every new record field is always present.

## 5. Import and export (Code Author)
- New format `exposure-stage-4-export` with `as_of_floor` and `known_floor` (also the `late_floor` of section 4). Accept stage 1-4. Verify the digest over the document as given.
- Stage-3 document: `as_of_floor` as declared; `known_floor` = highest day recorded. Stage-1/2 documents: both = highest day. The spec names stage 3 only; the same limits for older documents give the result of going through stage 3.
- Inside an older document a late scan, `since`, or a new event type is 422. In a stage-4 log a late scan must satisfy the section 4 limits; no request before an import can be late, so one check serves the whole log.
- Both floors survive a restart and a stage-4 round trip, and reset clears them. A failed import changes nothing. Stored replies of old advisories stay without the new fields; fresh reads have them.

## 6. Planner (Plan Author)
- **Rule 4 and `start`:** an exposure with `accepted_until >= day` is not owed: left off `start`'s list, `fill` and the check. A set may still close it on the way.
- **`best`, step 1 (correct):** weight 0 up to `accepted_until`, full after it.
- **Step 2, uncertain upgrades.** A past upgrade is done, failed, or unknown (no scan since). Unknown means either failed or done and reported late. From `reports` and `plans`, estimate the failure and late rates (counts with a prior), get the chance that the upgrade is still needed, and scale its value by it, so slots are not spent twice on finished work.
- **Step 3, team outages.** A recent run of failures in one team lowers the chance that its next upgrades are carried out; its value falls and the slots go to other teams.
- **Step 4, late flags.** Unflagged advisories may be exploited already; adjust the exploit forecast, if it pays.
- Correctness first. Steps 2-4 stay only if the mean paired gain over the previous version is clearly above its spread on seeds other than those used to choose.
- Rules 3 and 4 are always judged against what the service shows, never against guesses.
- **Measure:** offline copy of world_4's day loop with the keyed draws, all four profiles; losses compared with the kit's `World`, then HTTP.
- **Known limit from stage 3:** on artificially hard requirements a proof for rule 4 may not finish; it is logged.

## 7. Requirement -> check
| Requirement | Check |
|---|---|
| Amended range | published 0-1.2, runs 1.2, amend to 1.3 on day 12: opens day 12; narrowing it closes; day 11 unchanged |
| Amended severity | 50 -> 95 on day 12, opened day 5: live `fix_by` 12, `as_of` 11 gives 95; `opened_day` stays 5 |
| Withdrawal | gone live, present `as_of` the day before; amend, flag, withdraw again: 409 `withdrawn`; id cannot be published again |
| `since` | flag day 30 since 24: `as_of` 24 exploited, 23 not; with `known` 29 not; `since` 31, -1, null: 422; before publication: 409 |
| Late scan | live day 20: day 6 accepted, day 5 is 409; other requests at 19 are 409 |
| Late scan between two others | scans on 3 and 10, late one for 6: `as_of` 6-9 changes, live packages do not; `last_scan_day` 10 |
| Late scan splits or joins | exposure opened day 3, late scan 6 without the package, 10 with it: `opened_day` 10 live, 3 `as_of` 5 |
| Late scan and settings | criticality changed day 8, late scan for 6: criticality of 6, 8 and live unchanged |
| Same day | two scans of day 6, the second late: the second counts for day 6 |
| `known` | the above at `as_of` 7: `known` 19 shows the old view, 20 the new; `known` < `as_of`, > live day, or alone: 422 |
| `known`, brute force | random request sequences: every (`as_of`, `known`) equals a fresh service given only the allowed prefix |
| Acceptance | `overdue` false, weight 0, `accepted_until` set from `from` to `until`; back on `until`+1; two overlapping: the higher; foreign team 404; not open 409 |
| Rule 4 | the only closable exposure is accepted: an empty plan is lawful; its acceptance over: it is not |
| Import stage 3 | same replies; late scan before the highest day 409; `known` below it 422; `as_of` below it still works; again after a restart and a stage-4 round trip |
| Speed | largest volume, every deployment with late scans: all reads and scans under 1 s |

## 8. Order
1. Planner: carry over stage 3, acceptances in `start`, check and `best` (Plan Author); facts, episodes and section 3 (Code Author). 2. Requests, import. 3. Brute-force `known` check, full kit run. 4. Planner steps 2-4 by measurement, dashboard (accepted, withdrawn and amended state), RUN.md.
Needs: no new dependency, no outbound access, no new container settings.
