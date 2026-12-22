# Stage 2 plan (r1)

Baseline: stage-2/ at ee2f5e9. Same stack, same check order, same log-and-replay store. Stage-1 plan r1 and its review findings still hold.

## 1. Signatures (fixed now, Code Author can build on them)
`src/versions.js` (Plan Author):
```js
ECOSYSTEMS                                   // ['plain','wren','heron','crane']
parseVersion(ecosystem, text)                // opaque order, or null = not a version (422). Covers the 64-character limit
compareVersions(ecosystem, a, b)             // <0, 0 (same version), >0
versionKey(ecosystem, text)                  // equal strings <=> same version; use it for released/yanked lookups
inside(ecosystem, version, ranges)
packageKey(ecosystem, name)                  // 'heron/libz'; sorting keys as strings gives the record order
splitPackageKey(key)                         // { ecosystem, package }
```
(`packageKey` order is right: no ecosystem name is a prefix of another, so `/` never decides.)

`makePlan(input)` in `src/planner/index.js`; every map below that was keyed by package name is now keyed by `packageKey`:
```js
{ day, slots,
  deployments: Map(id -> { deployment_id, criticality, windows, packages: Map(packageKey -> version as scanned) }),
  releases:    Map(packageKey -> [version as released, ...]),        // yanked ones included
  yanked:      Map(packageKey -> [version, ...]),                    // any spelling; may lack a key
  freezes:     Map(deployment_id -> [{ from, until }, ...]),         // may lack a key
  advisories:  Map(advisory_id -> { advisory_id, ecosystem, package, ranges, severity, likelihood, published_day, exploited_day }),
  exposures:   Map(deployment_id -> Map(advisory_id -> { opened_day, fix_by })),
  plans:       Map(day -> { day, slots }) }
// -> [{ deployment_id, ecosystem, package, version }]   version = text of the release as released
```
Days are Numbers after `buildPlannerInput`, as now; map freeze `from`/`until` with the same `toDay` (it keeps order around the plan day).

## 2. State and API (Code Author)
- **Ecosystem** optional on release, advisory, scan entries, yank; default `plain`; any other value, null included, 422. Records always show it. The stored body hash stays that
  of the body as sent: leaving `ecosystem` out and writing `plain` are different bodies for §12.
- **Validation order inside the body:** ecosystem first, then the version text in that ecosystem. `introduced` older than `fixed` in that order; same version = 422.
- **Same version, not same text:** `already_released`, `unknown_release`, `already_yanked` use `versionKey`. A scan listing one package twice (same ecosystem and name) is 422; the same name in two ecosystems is fine.
- **Texts kept:** release as released; ranges as published; scan and exposure `version` as the latest scan wrote it (a rescan with another spelling updates it but the exposure stays the same one).
- **`POST /yanks`** (feed, key): 422 body -> key -> stale -> `unknown_release` -> `already_yanked` -> 200 with the released text. A yank closes and opens nothing. Releasing a yanked version again is `already_released`.
- **`POST /freezes`** (team, ops; others 403): 422 unless `day <= from <= until`; key; stale; 404 unknown deployment or another team's (body id, so after the key step, stored, as for `/tokens`); 201. Days of any size. Freezes may overlap.
- **`GET /exposures?ecosystem=`**: exact value or 422 (empty string too); combines with `deployment_id`, `limit`, `after`; `has_more` counts matching ones only.
- All new effects are log events, so restart and export carry them.

## 3. Export and import
New format name `exposure-stage-2-export`; import accepts it **and** `exposure-stage-1-export` version 1. For a stage-1 document: verify its digest over the document as given, replay its events with
`ecosystem` missing = `plain` (plan upgrades with three fields allowed), keep every stored response and body hash byte for byte. Never rewrite old responses. After it, a new export is stage-2 format holding both kinds of entries.
A stage-2 plan event has four fields per upgrade. Stage-1 DB files are not migrated (not asked).

## 4. Dashboard (Code Author)
One static page from `GET /dashboard`, no token, HTML with inline CSS and JS, `Content-Security-Policy: default-src 'none'; connect-src 'self'; style/script 'unsafe-inline'`. No storage of the token beyond the page.
- **Open:** calls `/summary` and `/exposures?limit=50[&ecosystem=]` with the token; shows both only when both are 200. 401/403 -> `dashboard-error` visible, fleet emptied and hidden (also when a refresh or filter call finds the token replaced).
  Network or 5xx -> an error message too, with a different text.
- **Races:** number each load; only the latest may draw. Refresh uses the token that opened the fleet and the current filter.
- **Exact integers:** `day`, `fix_by`, `risk` can exceed 2^53: read them with the `JSON.parse` source text, no separators, no rounding in the test-id elements.
- **`exposures`** holds rows only (use `tbody`); put the header, the empty message and "first 50 of more" outside it. All text through `textContent`.
- **Look:** header with day and refresh; five figures, risk and overdue set apart; toolbar with the filter; table with state shown by word and colour; narrow screens turn rows into cards with no sideways scroll.
  Visible focus, labels, `aria-live` on the error, busy state on the buttons, contrast 4.5:1. States: before opening, loading, error, empty fleet, empty filter, populated.

## 5. Planner (Plan Author)
- **Slots:** `plain` = one per upgrade; others = one per (package, version) used. A shared slot already paid is free for further deployments.
- **start:** §14 walk as reworded: for each exposure in rank order, the oldest non-yanked newer release that closes it *and* fits (`used < slots`, or its slot is already paid); none -> pass over; walk to the end.
- **check.js:** rules 3 and 4 with slots, yanks, freezes; `best` falls back to `start` when it fails.
- **best v1:** a candidate is a slot: one plain upgrade, or one (package, version) with every deployment open today that gains. Its value is the sum of the deployments' stage-1 values (saving now minus the best alternative on a later window at that
  day's prices, prices spread over a shared slot's members). Greedy by added value; then free joiners, also preventive ones that open nothing; then rule-4 fill. Frozen days are not windows, today or in the lookahead.
- **Measure:** offline copy of `world_2`'s day loop, choosing and confirming seeds apart, paired differences, then HTTP.

## 6. Requirement -> check
| Spec | Check |
|---|---|
| wren | `1.0.0-alpha < 1.0.0-alpha.beta < 1.0.0-alpha.1 < 1.0.0-beta < 1.0.0-1 < 1.0.0`; `+b1` = `+b2` = none; `-01` 422, `-0a` and `+01` fine |
| heron | `1.0.dev1 < 1.0a1 < 1.0b1 < 1.0rc1 < 1.0 < 1.0.post1 < 1.0.1 < 1!0.1`; `2.0` = `2` = `0!2.0.0`; `1.0a1.post1`, six numbers, `01` 422 |
| crane | `1.0~~ < 1.0~ < 1.0~rc1 < 1.0 < 1.0a < 1.0.1 < 1.0+x`; `1.0` = `1.0-0` = `0:1.00` = `1.`; ten digits 422; `1.0-1 > 1.0`; `1-2-3` 422 |
| length | 64 characters accepted, 65 refused |
| slots | three deployments to one heron version with `slots` 1; plain needs three; the same name in two ecosystems needs two |
| rule 4 | full slots but free joiners allowed; one slot left and a closable exposure -> plan is wrong |
| yank | the only fixing release yanked -> no upgrade, slot may stay free; scan of it still 200; exposure stays |
| freeze | first and last day inclusive; overlapping; other team 404; planning day outside |
| import | export of real stage 1 at f088560 -> import -> retries identical, next plan lawful, days continue, export again and import again |
| dashboard | wrong, team, replaced and empty token; filter; refresh keeps filter; 0, 1, 50, 51 exposures; script-like names cannot occur, but text is still escaped; no request leaves the host |
| volume | 300 deployments with 30 packages, and the skewed case of stage 1 in each ecosystem, every call < 1 s |

## 7. Order
versions.js (now) -> planner start + check -> service -> best v1 -> dashboard polish and measured improvements.
