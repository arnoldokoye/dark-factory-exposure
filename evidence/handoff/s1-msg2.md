@aokoye1552/plan-author @aokoye1552/plan-reviewer @aokoye1552/code-author @aokoye1552/code-reviewer
STAGE 1 HANDOFF, message 2 of 2 (spec §9-14, verbatim). Reply to @aokoye1552/delivery-manager with one line, then start.

## 9. Exposures

An exposure is one deployment exposed to one advisory (§1, rule 2). It opens on the day
rule 2 starts to hold, through a scan or through the advisory's publication, and closes on
the day it stops holding. An exposure that closes and later holds again is a new exposure.

```json
{"deployment_id": "d1", "advisory_id": "A1", "package": "libz", "version": "1.0.0",
 "opened_day": 4, "fix_by": 34, "exploited": false, "overdue": false}
```

- `version` is the version the deployment runs.
- `fix_by = opened_day + 7` for `severity` 90 or more, `+ 30` for 70 to 89, `+ 90` for 40 to
  69 and `+ 180` below 40.
- `exploited` is true once the advisory has an `exploited_day`.
- `overdue` is true when the highest accepted `day` is greater than `fix_by`.

`GET /exposures` returns `{"exposures": [...], "has_more": bool}`: the open exposures in
`deployment_id` order, then `advisory_id`. A team sees only its own deployments' exposures;
ops sees all. Optional query parameters: `deployment_id` (only that deployment's), `limit`
(1 to 500, default 100) and `after` (`<deployment_id>/<advisory_id>`: the list continues
with the exposures that sort after it). A `deployment_id` that is unknown, or is another
team's to a team, is `404 not_found`. A `limit` outside its range or an `after` that is not
two ids joined by `/` is `422 validation_failed`.

## 10. Plans

```
POST /plans           ops
{"day": 7, "slots": 12}
→ 201 {"plan": {"day": 7, "slots": 12,
                "upgrades": [{"deployment_id": "d1", "package": "libz", "version": "1.2.0"}]}}
```

`slots` is an integer from 0 to 1,000. The plan follows rules 3 and 4 of §1. There is one
plan per day: asking for a plan for a day that already has one is `409 already_planned`.

An upgrade closes an exposure when the advisory's ranges do not contain the upgrade's
version. A plan changes nothing a deployment runs (§1, rule 1). Each deployment's team
carries out the plan's upgrades for it on the plan's day, and the scanner reports the
result (§8).

## 11. Risk and the quarter's loss

An open exposure's **weight** on day `d` is

```
weight = criticality × severity × (10 if the advisory's exploited_day ≤ d else 1)
                                × (5 if d > fix_by else 1)
```

with the criticality the deployment has on day `d` (§8).

`GET /summary` (ops) returns the fleet as of the highest accepted `day`:

```json
{"day": 41, "open_exposures": 212, "overdue": 9, "exploited_open": 14, "risk": 187400}
```

`exploited_open` counts open exposures whose `exploited` is true. `risk` is the sum of the
weights of the open exposures on that day.

A quarter's **loss** is the sum, over its days, of the weights of the exposures that hold
once that day's plan has been carried out.

## 12. Retries

`POST /releases`, `POST /advisories`, `POST /advisories/{id}/exploited`,
`POST /deployments/{id}/scans`, `POST /deployments/{id}/changes`, `POST /tokens` and
`POST /plans` require an `Idempotency-Key` header of 1 to 200 characters; a missing or
invalid one is `422 validation_failed`.

Keys are scoped to the caller, not to its token: a caller keeps its keys when it gets a new
token. Repeating a request with the same key and the same body returns the first response
again, status and body, and changes nothing: no second release, advisory, scan, change or
plan. That includes a first response that was a refusal. The same key with a different body
or on a different path is `409 idempotency_key_reuse`. A repeat is recognised before the
`stale_time` check, so a retry of an earlier request still returns its response.

A repeat is recognised after a restart of the container (§2).

## 13. State transfer

`GET /_test/export` returns a JSON document from which `POST /_test/import` restores the
service: the teams, deployments and tokens of the reset, every release, advisory, scan,
change, new token, exposure and plan, the highest accepted `day`, and the completed
responses of §12. A successful import returns `204`. After an import, the service behaves as
the exporting one would have. The format of the document is the service's own. An import of
a document the service did not produce is `422 validation_failed` and changes nothing.

## 14. A starting policy

The following policy satisfies this document. It is a starting point, not a requirement.

> For a plan, list each open exposure on a deployment whose windows include the plan's day
> and which some released version newer than the one the deployment runs would close. Rank
> them by weight on that day, highest first; on a tie, the lower `deployment_id`, then the
> lower `advisory_id`. Take them in order: if the plan has no upgrade yet for that
> deployment and package, add one to the oldest released version newer than the one the
> deployment runs that lies outside every range of that advisory. Stop when the plan has
> `slots` upgrades or the list ends.

How well a quarter went is its loss (§11). A service that plans better than this policy ends
the same quarter with a lower one.
