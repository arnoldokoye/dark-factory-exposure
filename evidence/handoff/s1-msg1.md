@aokoye1552/plan-author @aokoye1552/plan-reviewer @aokoye1552/code-author @aokoye1552/code-reviewer
STAGE 1 HANDOFF, message 1 of 2 (task + spec §1-8). Message 2 has §9-14. When you have both, reply to @aokoye1552/delivery-manager with one line "RECEIVED 1+2", then start your item. No other chatter.

TASK. We are building stage 1 of 4 of the Exposure backend. Only stage 1 may be opened now: never open a later stage's spec, test folder or simulator. Do not ask the human anything; resolve questions from the spec among seats and send me the decision. Build to the spec, never to the tests.
Result repo: /Users/arnoldokoye/Applications/darkfactory/band-work/result (branch main). Stage folder: stage-1/ (own Dockerfile, RUN.md, all source; no .git inside, no symlinks, no build/runtime artifacts committed). Commit as you go; stage only your own files (git add <paths>; git commit <paths>); never amend, rebase or squash; prefix commit subjects with your seat name.
Working folder (kit): /Users/arnoldokoye/Applications/darkfactory/starfield-buildathon-2026 (read-only). Scoring method: docs/participant-guide.md, "The Exposure score". Stage-1 simulator: challenges/exposure/test/world_1.py with held.py; shipped checks: test/stage_1/.
Check outputs: /Users/arnoldokoye/Applications/darkfactory/band-work/checks (only other writable place; use your subfolder under checks/stage-1/).
Check command, from the kit folder: .venv/bin/python -m harness run --track exposure --repo /Users/arnoldokoye/Applications/darkfactory/band-work/result --stage 1 --mode isolated --out /Users/arnoldokoye/Applications/darkfactory/band-work/checks/<new name>
Machine has 8 GB: ONE Docker build/container/harness run at a time. Code Author owns Docker until the candidate is posted, then Code Reviewer. Stop your containers when done. Stop only processes you started, by PID.

FINAL means, for one exact commit: shipped checks pass in isolated mode; a non-author reviewed it against the spec (including what shipped checks never ask); score estimated on several fresh seeds with world_1 against our own build of the §14 starting policy, and improved over it. Matching the starting policy scores zero. Stage 1 must be final by 2:45 AM ET; faster is better (read the clock with `date`).

ITEMS (one owner per file)
- Plan Author: by 01:12 write a short plan (language/storage, module split, the planner interface, durability, retries, export/import, planner idea) to checks/stage-1/plan/plan.md and send it to Plan Reviewer (copy Code Author) with that path. After APPROVE, you build and commit the planner module(s): the literal §14 starting policy AND the improved policy, switchable by env var PLANNER=start|best (default best), plus their unit tests. You own those files only.
- Plan Reviewer: meanwhile, prepare your checklist from the spec; review the plan as soon as it arrives (one round if possible, verdict to Plan Author, Code Author and me).
- Code Author: after APPROVE, build and commit everything else in stage-1/ (service, persistence, Dockerfile, RUN.md, tests). You may read and prepare meanwhile, but no stage-1 code before APPROVE. Post the full commit hash to me and Code Reviewer when the integrated candidate builds and passes your tests (target 01:50).
- Code Reviewer: now write independent black-box acceptance checks from the spec (check order, idempotent replays incl. refusals, stale_time, concurrency to 50, kill -9 restart, export/import, 1 s latency at full data volume) and a score script (guide method: PLANNER=start vs best, several seeds) in checks/stage-1/code-reviewer/. Then review the posted commit and run the checks.

SPEC (verbatim, challenges/exposure/spec/stage-1.md)
# Exposure — Stage 1: what runs, what is exposed, what to patch

This stage defines the initial service and its API.

Work from the requirements in this document. Source code, API documentation and schemas from
existing products in this domain must not be used.

## 1. Scope

Exposure is the backend that tracks which software an organization's deployments run, which
published advisories that software is exposed to, and which upgrades to make each day with
the maintenance time available. Only the HTTP API is required.

The service does not run the fleet. A security feed publishes releases and advisories, a
scanner reports what each deployment runs, and operations asks each day for a patch plan.
Which upgrades go on the plan is the service's decision.

The following apply to all operations, including concurrent requests and retries:

1. What a deployment runs is what its latest scan reported. Nothing else changes it.
2. A deployment is exposed to an advisory exactly while it runs the advisory's package at a
   version inside one of the advisory's ranges.
3. A plan upgrades only deployments whose windows include the plan's day, only packages the
   deployment runs, and only to a released version newer than the one it runs. It makes at
   most `slots` upgrades and at most one per deployment and package.
4. A plan makes fewer than `slots` upgrades only when no further upgrade allowed by 3 would
   close an open exposure.
5. An exposure's fix-by day is set when the exposure opens and never changes.

Days are integers and all arithmetic is exact. Vulnerability scanning, exploit detection,
installing software and notifying people are out of scope. Teams and deployments all exist
before they can be referenced.

## 2. Delivery and deployment

Deliver an HTTP service, a `Dockerfile` and a `RUN.md` with a command that builds and
starts the service without manual setup. Language, framework and storage are unrestricted.

The submitted `Dockerfile` is built, the resulting image is started with `-e PORT=<port>`
and a port mapping, and only its HTTP behaviour is exercised. Runtime networking has no
outbound access.

### Resource limits

| Limit | Value |
|---|---|
| CPU | 2 vCPU |
| Memory | 3 GiB |
| Start to first healthy response | 60 s |
| Concurrent requests | up to 50 in flight |
| Data volume | up to 20 teams, 300 deployments, 100 packages, 3,000 releases, 600 advisories, 30 packages per deployment and 180 days |
| Per-request timeout | 1 s (10 s for `POST /_test/reset` and `POST /_test/import`) |
| Outbound network | available during `docker build`, **none at run time** |
| Disk | kept across a restart of the container |

State survives a restart of the container, including one that gives the process no chance to
shut down: every response the service has sent stays true after it.

## 3. Days and versions

**Days.** Every request that changes state carries `day`, an integer 0 or more. The service
takes the day from the request and never from its own clock. A request whose `day` is lower
than the highest `day` the service has accepted is refused with `409 stale_time`, changing
nothing. The highest accepted `day` rises only with a `200` or `201` response. A day `d` is
in a deployment's windows when `d mod 7` is one of its `windows`.

**Versions.** A version is `MAJOR.MINOR.PATCH`: three non-negative integers of at most 9
digits each, separated by dots, with no leading zero (`0` itself is allowed) and nothing
else. Versions compare component by component, as numbers: `1.10.0` is newer than `1.9.0`.
Any other text where a version is expected is `422 validation_failed`.

**Ranges.** A range is `{"introduced": <version or null>, "fixed": <version or null>}`. A
version `v` is inside it when `introduced` is null or `v` is at least `introduced`, and
`fixed` is null or `v` is older than `fixed`. When both are versions, `introduced` is older
than `fixed`.

**Names.** A package name matches `^[a-z0-9][a-z0-9-]{0,63}$`. Ids (`team_id`,
`deployment_id`, `advisory_id`) match `^[A-Za-z0-9_.:-]{1,64}$`. Wherever names or ids
give an order, they compare as strings, character by character.

## 4. Runtime contract

- `GET /health` returns `200` once the service is ready.
- Errors are `{"error": {"code": "<code>", "message": "<text>"}}` with the status given in
  this document. A malformed body, a missing field, a wrong type or a value out of range is
  `422 validation_failed`. A request body, or an object inside it, with a field that is not
  named for it is `422 validation_failed`. An unknown id in a path is `404 not_found`.
- A request is checked in this order, and the first failure is the response: the token, what
  the caller may do, the ids in the path, the body, a repeated key (§12), `stale_time` (§3),
  then the state the request needs.
- `POST /_test/reset` replaces all state with the body below and returns `204`. An invalid
  body is `422 validation_failed` and changes nothing.

```json
{
  "teams":       [{"team_id": "t1", "token": "..."}],
  "deployments": [{"deployment_id": "d1", "team_id": "t1", "criticality": 3, "windows": [0, 3]}],
  "feed_token": "...", "scanner_token": "...", "ops_token": "..."
}
```

Ids and tokens are unique non-empty strings. `criticality` is an integer from 1 to 5.
`windows` is a non-empty list of distinct integers from 0 to 6. Every deployment's `team_id`
is a listed team. After a reset the highest accepted `day` is 0 and there are no releases,
advisories, scans or plans.

## 5. Callers

Every endpoint except `/health` and the `/_test/` endpoints requires
`Authorization: Bearer <token>`. A missing or unknown token is `401 unauthenticated`. A token
that is known but not allowed to make the call is `403 forbidden`.

| Caller | May |
|---|---|
| feed | publish releases and advisories; flag an advisory exploited |
| scanner | report scans |
| team | read its own deployments and their exposures |
| ops | ask for plans; change deployments; give new tokens; read every deployment, exposure and advisory, and the summary |

Another team's deployment is `404 not_found` to a team, not `403`.

```
POST /tokens      ops
{"team_id": "t1", "token": "...", "day": 12}
→ 200 {"token": {"team_id": "t1", "day": 12}}
```

Ops gives the feed, the scanner or a team a new token. The body names exactly one of `role`,
`feed` or `scanner`, and `team_id`; anything else is `422 validation_failed`. An unknown
team is `404 not_found`. A token that any caller holds or has held is `409 token_taken`.
From then on the caller's old token is unknown and the new one acts as that caller. The
answer does not repeat the token.

## 6. Releases

```
POST /releases        feed
{"package": "libz", "version": "1.2.0", "day": 0}
→ 201 {"release": {"package": "libz", "version": "1.2.0", "day": 0}}
```

A package exists once it has a release. Releasing a package and version that are already
released is `409 already_released`.

## 7. Advisories

```
POST /advisories      feed
{"advisory_id": "A1", "package": "libz",
 "ranges": [{"introduced": "1.0.0", "fixed": "1.2.0"}],
 "severity": 75, "likelihood": 120, "day": 3}
```

`ranges` holds 1 to 10 ranges. `severity` is an integer from 0 to 100 and `likelihood` an
integer from 0 to 1,000 (per mille). The package need not have a release yet. A known
`advisory_id` is `409 already_exists`. Accepted: `201` with

```json
{"advisory": {"advisory_id": "A1", "package": "libz",
              "ranges": [{"introduced": "1.0.0", "fixed": "1.2.0"}],
              "severity": 75, "likelihood": 120,
              "published_day": 3, "exploited_day": null}}
```

```
POST /advisories/{advisory_id}/exploited      feed
{"day": 9}
→ 200 {"advisory": {..., "exploited_day": 9}}
```

An advisory already flagged is `409 already_exploited`. `GET /advisories/{advisory_id}`
(ops) returns `{"advisory": {...}}`.

## 8. Deployments and scans

```
POST /deployments/{deployment_id}/scans      scanner
{"day": 4, "packages": [{"package": "libz", "version": "1.0.0"}]}
→ 200 {"deployment": {...}}
```

The list replaces everything the deployment runs; an empty list means it runs nothing. A
package listed twice is `422 validation_failed`. A package and version that have not been
released is `409 unknown_release`.

```
GET /deployments/{deployment_id}       team (own), ops
{"deployment": {"deployment_id": "d1", "team_id": "t1", "criticality": 3,
                "windows": [0, 3],
                "packages": [{"package": "libz", "version": "1.0.0"}],
                "last_scan_day": 4}}
```

`packages` is in package order. `last_scan_day` is `null` before the first scan.

```
POST /deployments/{deployment_id}/changes      ops
{"day": 20, "criticality": 5, "windows": [1, 4]}
→ 200 {"deployment": {...}}
```

A change carries `day` and at least one of `criticality` and `windows`, each as in §4. From
the change's `day` on, the deployment has the new values: its record, its weights (§11) and
the plans asked for after the change (§10) use them. A change does not move the fix-by day
of an exposure already open.

The scanner reports a deployment on the first day it sees a change in what it runs. What
runs changes when a team carries out an upgrade from a plan, and when a team deploys on its
own.

