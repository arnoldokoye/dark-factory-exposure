# Stage 1 plan (r1)

## 1. Stack
Node 22 (`node:22-alpine`, pinned minor), plain ES modules, **zero npm dependencies**, `node:http` + `node:sqlite`.
One process, one thread: every state-changing request runs check -> decide -> commit -> respond synchronously, so
concurrent requests are serialised with no locks. Nothing is fetched at run time. DB in `/data/exposure.db`
(created in the image, not an anonymous volume, so it stays with the container across `docker restart`/kill).

## 2. Modules (one owner per file)
| File | Owner | Role |
|---|---|---|
| `src/server.js` | Code Author | HTTP, routing, check order, error shape, listens on `PORT` after recovery |
| `src/validate.js` | Code Author | strict body/query/header validation, unknown fields refused |
| `src/state.js` | Code Author | in-memory state and `apply(event)`; exposures open/close; summary |
| `src/store.js` | Code Author | SQLite log, recovery, export/import |
| `src/versions.js` | Plan Author | `parseVersion`, `compareVersions`, `inside(parts, ranges)`; shared by all |
| `src/planner/index.js` | Plan Author | picks start/best from `PLANNER`; validates own output; falls back |
| `src/planner/start.js` | Plan Author | literal section 14 |
| `src/planner/best.js` | Plan Author | improved policy |
| `test/planner*.test.js`, `test/versions.test.js` | Plan Author | `node --test` |
| other tests, `Dockerfile`, `RUN.md`, `package.json` | Code Author | `package.json` has `"type":"module"` |

## 3. Planner interface (pure: no I/O, no clock, never mutates its input)
```js
import { makePlan } from './planner/index.js';
makePlan({
  day, slots,
  deployments: Map(deployment_id -> { deployment_id, criticality, windows:[int], packages: Map(package -> version string) }),
  releases:    Map(package -> [version string, ...]),            // any order
  advisories:  Map(advisory_id -> { advisory_id, package, ranges, severity, likelihood, published_day, exploited_day }),
  exposures:   Map(deployment_id -> Map(advisory_id -> { opened_day, fix_by })),  // open only
}) // -> [{deployment_id, package, version}]  (plain strings, ready for the response)
```
The state may use exactly these maps, so no copying is needed; extra fields are ignored. Work is bounded by counts,
not by a clock (deterministic): target < 50 ms at full volume in the container, because 50 in-flight plan
requests share one thread. `makePlan` checks rules 3 and 4 on the result and falls back to `start` on any violation or throw.
`versions.js`: `parseVersion(s)` -> `[maj,min,pat]` or `null` when not a version; `compareVersions(a,b)` on strings -> <0/0/>0;
`inside(version, ranges)` -> bool.

## 4. State, durability, recovery (sections 2, 3, 9)
- SQLite, `journal_mode=WAL`, `synchronous=FULL`. Table `log(seq, json)`; row 0 is the reset body. Each keyed request that
  reaches the key step appends ONE row: caller, key, path, canonical body, status, response, and (if accepted) its effect.
  Commit happens **before** the response is written. State memory changes only after the commit succeeds; a failed commit is a 500 with no change.
- Start: replay the log through the same `apply(event)`. A plan's row holds its upgrades, so replay never re-plans. Then listen.
- A reset/import swaps the whole log in one transaction, then replaces memory.
- `opened_day`/`fix_by` are set at open and stored on the exposure. On a scan: drop exposures no longer holding, keep those still
  holding (update `version` only), open new ones on the scan's day. An exposure still holding at another version stays the
  same exposure. An advisory publication opens on its `day` for every deployment whose latest scan matches.
- `overdue`, summary and exploited are derived at read time from the highest accepted day. That day starts at 0 and rises only on 200/201
  of a request that carries `day`.

## 5. Request order and retries (sections 4, 5, 12)
token 401 -> role 403 -> path ids 404 -> body and Idempotency-Key 422 -> key lookup -> `stale_time` -> state (404 team in `/tokens`, 409s).
- Key scope is the caller: `feed`, `scanner`, `ops`, `team:<id>`; survives a new token.
- "Same body" = equal canonical JSON of the parsed value (sorted keys). Same key + same path + same body -> stored status and body.
  Otherwise 409 `idempotency_key_reuse`, which is not stored and does not replace the first response.
- Every outcome after the key lookup is stored, refusals included (`stale_time`, 409s, 404 team). **Decision D1:** responses refused before that
  step (401, 403, path 404, 422) do not use up the key, since section 4 stops at the first failure.
- Another team's deployment is 404 to a team. `/exposures` with feed/scanner is 403, `/summary`, `/advisories/{id}` are ops only.
- Tokens: a set of every token ever held (reset tokens included) -> `token_taken`; only current ones authenticate.
- Strict types: booleans and `1.0`-style floats are judged by value (`Number.isInteger`), booleans/strings refused. Bad JSON, non-object, unknown
  field at any depth -> 422. Strings compare by code point (all ids are ASCII, so `<` is right; never `localeCompare`).
- `changes`: at least one of criticality/windows. `scans`: duplicates 422 before `unknown_release` 409.
- `/exposures`: parse `limit` as `^[0-9]+$` in 1..500; `after` split into exactly two valid ids at `/`; compare the pair (deployment, then
  advisory), not the joined string. `after` need not exist.

## 6. Export / import (section 13)
Export `{format, version, reset, log:[...], digest}`; digest = SHA-256 of canonical JSON of the rest. Import checks shape and digest, builds the new
state fully by replay in a side object, and only then swaps. Any mismatch or replay failure -> 422, no change. Body size limit
at least 256 MB for reset/import; 10 s limit. After import the retries, tokens, days, plans and exposures behave as on the exporter.

## 7. Limits
Reads: exposures kept per deployment, with advisory ids sorted; page with a walk from `after`. Summary is one pass. Memory: tens of thousands of
open exposures and < 100k log rows, far below 3 GiB. Each write is one fsync (a few ms).

## 8. Planner
**Objective.** Minimise sum over days d of the weights of exposures holding after day d's plan. Decision per day: a set S of (deployment, package, version),
|S| <= slots, one per (deployment, package), windows and newer-release rules; |S| < slots only if no allowed upgrade closes an open exposure.
**start:** section 14, literal; ties exact.
**best v1 (correct first):** score each (deployment, package, version) as a whole:
 1. weight closed by that version minus weight still held, summed over *all* advisories of the package (start looks at one);
 2. expected growth: `likelihood` gives a chance of x10, known `fix_by` gives a dated x5;
 3. saving is counted up to that deployment's *next window day* (waiting costs 7 days on a one-day window, 1 on a daily one);
 4. spare slots do preventive upgrades to the version least likely to be hit by later advisories, using rates learned from published
    history. Rule 3 allows them. Slots go to closers first whenever rule 4 would otherwise be broken.
**Then, by measurement:** lookahead over the coming windows with contention for slots (assignment / marginal values), learned arrival rates per package.
No parameter is tied to a seed.
**Measuring.** Fast offline replay of `world_1.make_quarter(seed)` for search on one set of seeds; confirmation on fresh seeds, paired against `start`, then
over HTTP with `world_1` + `held.quarter_score`. Keep a change only when mean paired gain clearly exceeds its standard error. A per-exposure lower bound
(each closed at its first feasible window, unlimited slots) shows what is left.

## 9. Requirement -> check
| Spec | Check |
|---|---|
| §1.1 | after `POST /plans`, `GET /deployments` is unchanged until a scan |
| §1.2, §3 | boundary versions: introduced inside, fixed outside, null ends, `1.10.0` > `1.9.0`; 10-digit part and `01.0.0` -> 422 |
| §1.3-4 | generated fleets: brute-force both rules on every plan; `slots` 0; slots larger than work |
| §1.5, §8 | change criticality after open: `fix_by` same, risk uses new value from that day |
| §3 stale | refused request with high `day` does not raise the highest day |
| §4 order | request wrong in two ways returns the earlier failure, for each adjacent pair |
| §5 | rotate token: old 401, old value again `token_taken`, keys still replay |
| §9 | close and reopen gives new `opened_day`; version-to-version move while still inside keeps it; paging over `limit=1` equals the full list |
| §12 | replay of 2xx and of a 409, after a later day, after `kill -9`; 50 concurrent identical posts -> one effect, 50 equal answers |
| §2 | `docker kill -s KILL` right after a response, `docker start`: the response is still true |
| §13 | export -> reset -> import -> compare all reads, retries and next plan; altered document -> 422, no change |
| §2 limits | `largest()` quarter: every call < 1 s |

## 10. Order
versions.js + planner/index.js + start.js first (so the service can integrate at once) -> service -> black-box checks -> best v1 -> measured improvements.
Assumption D1 above is the only reading not fixed word for word by the spec; reviewer please confirm.
