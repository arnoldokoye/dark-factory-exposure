# Stage 3 plan (r1, planner section r3)

Baseline: stage-3/ at 7aa33c0. Same stack, check order and log-and-replay store. Stage-1/2 plans and their findings still hold.

## 1. Signatures (fixed now)
`src/versions.js` is unchanged. A requirement holds when `inside(ecosystem, version, [range])`.
`makePlan(input)` takes one more map; everything else stays as in stage 2:
```js
requires: Map(packageKey -> Map(version as released -> [{ package: packageKey, range: { introduced, fixed } }]))
```
`package` in a requirement is the full key (`wren/libz`), not the bare name. Releases that require nothing, and packages without any such release, may be left out. A missing `requires` map means nothing is required.

## 2. Requirements and `via` (Code Author)
- **Validation of `requires`:** optional; an array of 0 to 10 objects with exactly `package` and `range`; `null`, an extra field (`ecosystem` included), a bad name, the release's own package, the same package twice, or a bad range is 422.
  Range bounds are versions of the release's ecosystem, `introduced` older than `fixed`. The named package need not exist.
- **Record:** `requires` always shown, ranges as sent, `[]` when none. The idempotency hash stays that of the body as sent (`[]` and leaving it out are different bodies). Stored replies are never rewritten.
- **Lookup** is by version, not text: a scan of `1.0.0+b7` has the requirements of released `1.0.0`. Use the released text found with `versionKey`.
- **`via`:** edges go from a running package to each package its release requires **that also runs there**, whether or not the requirement holds. Top-level = no incoming edge. Walk from each top-level package with a visited set.
  A cycle nobody outside requires has no top-level package, so `via` is `[]`. Names are bare, sorted by code unit, no repeats. Compute once per deployment when its packages change; all edges stay in one ecosystem.
- `via` belongs to exposures only (list rows); it follows the latest scan. A later release cannot change it, because a running version is already released.

## 3. Reading the past (Code Author)
Keep facts, not copies of exposure lists:
- per deployment, one snapshot for each day on which it changed, overwritten within that day: `{ day, criticality, windows, packages, via, last_scan_day }`; before the first, the reset values;
- per (deployment, advisory), the list of days on which it opened (append only).

At day `d`: take each deployment's latest snapshot with `day <= d`; its exposures are the advisories with `published_day <= d` covering its packages; `opened_day` is the last opening `<= d`, `fix_by` follows from it and the severity.
`exploited` = `exploited_day <= d`; `overdue` = `d > fix_by`; risk uses the snapshot's criticality. An exposure that closed and reopened within one day has that day as `opened_day`, as now.
- **Order of checks:** token, role, path id (404), `limit`, `after`, `as_of`. The existing order of `deployment_id` and `ecosystem` stays; `as_of` comes last. `as_of` is a decimal integer without sign, blank or leading zero, `floor <= as_of <= highest day`, else 422. Empty and repeated values are 422. Days may exceed 2^53.
- A team may use it on its own deployments; the summary is still ops only. `as_of` = the highest day equals the live answer. Windows and frozen days do not matter to it.
- The highest day can rise through a token, freeze or yank, so `as_of` may name a day with no snapshot.
- Log replay rebuilds all of this on restart; no new table is needed.

## 4. Import (Code Author)
- New format name `exposure-stage-3-export`; accept it plus stage-2 and stage-1 exports. Verify each digest over the document as given. Old release events have no `requires` (= `[]`); one inside an old document is 422. Replies stay byte for byte.
- `floor` = the highest day of the imported stage-1/2 document, else 0. It must survive a restart **and** a stage-3 export and import. A stage-2 document that itself came from stage 1 counts with its own highest day. A failed import changes nothing.

## 5. Planner (Plan Author)
**Rule 3 as checked.** For each deployment: positions after its upgrades. For each running package `p` and requirement `p -> q`: if `p` or `q` moved, `q` must run inside the range. A requirement between two packages that did not move may already be broken. A release requiring a package that does not run there can never be a target.

**Catalog.** Each release gets its requirements as position spans of the required package, once per package. Then no policy compares versions per deployment.

**`bundle.js`: the set search, exact.** Input: deployment, upgrades already in the plan, package to move and the positions that close the exposure, slots left, slots already paid. Take a broken requirement `p -> q` touching a moved package; it can only be mended by moving `q` into the range or `p` to a newer release,
each package at most once; branch on those. Domains are pruned first (positions with no support are dropped until nothing changes), so chains and most cycles need no search. Order: fewest upgrades for `start`, fewest new slots for `best`.
Finding a set is a constraint problem with exponential worst cases, so there is a step limit per search, set far above what generated and dense test cases need; hitting it is logged.

**`start`.** Walk as in stage 2, a version being allowed only when the single upgrade satisfies rule 3 with the plan so far. After a walk that added something, walk again. After one that added nothing, the first exposure closable by a set gets one with the fewest upgrades (ties: fewest new slots, then oldest versions). Stop when none is left.

**`check.js`.** Rule 3 on the finished plan; rule 4 by asking `bundle.js` for every exposure still open on an open deployment while slots remain. `best` falls back to `start` on any problem.

**`best` v1.** An offer is a set of slots, not one slot: a move plus what it needs, joined by every deployment that gains from the same slots. Value = the members' stage-2 values summed over all packages moved; choose by value per unpaid slot; then free joiners, rule-4 fill with sets, and preventive upgrades that keep requirements.
Later, if measured to help: waiting for a client's catch-up release; exact choice per deployment at slot prices.

**Measure.** Offline copy of `world_3`'s day loop, all three profiles, choosing and confirming seeds apart, paired differences; losses compared with the kit's own `World`; then HTTP.

**r3, as built at 9f9f938 (replaces what differs above).** `bundle.js` became `site.js`.
- *Two questions.* `start` asks for a set of the smallest size (tried in growing sizes). `best` and `check.js` ask only whether any set exists, which is what rule 4 says; the first one found, of whatever size, answers it.
- *Three answers.* A set; null, proved that there is none; `INCONCLUSIVE`, the work limit was reached. Limits count work done, per search and per phase (`WORK` in `site.js`), not steps.
- *Rule-4 check.* Exact whenever no search is inconclusive. Otherwise an underfilled plan is `UNPROVEN`, never lawful.
- *Settling it.* `index.js` adds the set the check found (3 rounds at most); then `spare.js` fills the free slots with lawful upgrades. Rule 4 asks nothing of a full plan.
- *Open corner.* Inconclusive, and not enough lawful upgrades found to fill the slots: returned and logged as unproven.

## 6. Requirement -> check
| Spec | Check |
|---|---|
| requires | 10 accepted, 11 refused; own package, twice, `null`, extra field 422; required package without a release 201; record `[]` |
| via | the spec example; diamond; two-package cycle alone (`[]`) and with an outside client; requirement whose range does not hold still gives an edge; required package not running gives none |
| rule 3 | `libz 2.0.0` refused under `api <2.0.0`; already broken pair left alone is fine; target needing an absent package never planned |
| rule 4 | spec example: 3 slots -> three upgrades, 2 slots -> none allowed; shared slot already paid lowers the price; a two-package cycle moved together |
| exactness | small random fleets: `bundle.js` against trying every set, both for existence and for the fewest upgrades |
| as_of | for each day of a played quarter, all three endpoints equal the live answers recorded at that day's end; two scans in one day; reopened exposure; changed criticality; `-1`, `01`, `1.0`, empty, highest + 1 422 |
| check order | unknown deployment + bad `as_of` 404; bad `limit` + bad `as_of` 422 |
| import | real exports of stage 1 (f088560) and stage 2 (123b228): replies identical, `as_of` = floor works, floor - 1 is 422, also after restart and after exporting and importing again |
| volume | 300 deployments with 30 packages, 10 requirements each, cyclic, 600 advisories: plan and `as_of` reads < 1 s |

## 7. Order
planner input and catalog -> `bundle.js` -> `start` and `check.js` (commit) -> `best` v1 (commit) -> measured improvements.
