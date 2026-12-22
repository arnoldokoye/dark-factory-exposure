# Stage 3 review evidence for `4a9aaec`

Full revision `4a9aaec4ce32c46f7adfbfe0908fdf003110038c`. The Stage 1 and Stage 2 trees match their frozen revisions. The Plan Reviewer checks ran from a clean detached checkout in the review output folder. Code Author's isolated shipped report identifies this exact revision and records Stage 1 8/8, Stage 2 12/12, and Stage 3 6/6.

## Approved-plan finding 2

The set checker distinguishes proven infeasibility from a found bundle only by whether `Site.smallestSet` returns a set. A reachable branch at the cap is abandoned in `site.js`, and a capped call with no found bundle returns `null`. `check.js` then returns `null` as its success verdict on an underfilled plan. `index.js` logs `ranOut` and returns the upgrades. The `start` policy returns directly.

The controlled harness `check_search_exhaustion.mjs` first confirms the checked fixture has a legal two-package closer and that the real search finds it. It then injects the budget-exhaustion return shape at the solver boundary. The checker reports success instead of an inconclusive result. The command exited 1 at the assertion that distinguishes these cases.

```sh
/Users/arnoldokoye/.nvm/versions/node/v22.16.0/bin/node \
  --no-warnings checks/stage-3/code-reviewer/check_search_exhaustion.mjs result/stage-3
```

This is a controlled budget-branch reproduction. It does not show that the natural search reaches the cap on the fixture. A fix must propagate a distinct exhausted outcome through rule-4 validation and must have a conclusive path before acknowledging an underfilled plan. The cost-deepening deviation also needs to match the approved design or be recorded in a revised plan with an exact rule-4 check.

## Plan Reviewer suite

The original `check_s3.py` exited 1 at its call to `/releases/yank`. Correcting the obsolete routes exposed a second fixture error where it counted nonplain shared slots per team. The Stage 2 contract shares those slots across deployments.

The review wrapper leaves the original script unchanged. Its isolated copy uses `POST /yanks` and `POST /freezes` with the specified request and status and counts Wren groups by package and version order. That copy passed all nine groups, including 35 generated plans in each mode, historical reads, and byte-for-byte import replays. The detached-checkout report is `peer-4a9aaec-spec-fixtures/report.json`.
