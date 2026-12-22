# Stage 1 review

**APPROVE** `f088560cc8c148c1adf293715bfd7302e59293a9`. The result repository was clean at that commit before and after the dispatched shipped run. The independent runner built the archived committed Stage 1 tree, with no symlinks or submodules, and ran it on an internal Docker network with 2 vCPU and 3 GiB. The review did not modify the candidate.

## Acceptance

| Check | Exit | Result |
| --- | --- | --- |
| `review_run.py f088560cc8c148c1adf293715bfd7302e59293a9 --out checks/stage-1/code-reviewer/final-f088560` | 0 | All 14 acceptance groups passed. |
| `python -m harness run --track exposure --repo /Users/arnoldokoye/Applications/darkfactory/band-work/result --stage 1 --mode isolated --out /Users/arnoldokoye/Applications/darkfactory/band-work/checks/stage-1/code-reviewer/final-f088560/shipped` | 0 | Eight Stage 1 checks passed. The report identifies the approved commit. |
| `git diff --check 0cbe56d f088560` | 0 | No whitespace errors. |

- The original skewed fleet took 0.112 s to plan, compared with 9.234 s at baseline. The balanced maximum-volume plan took 0.218 s, and the slowest of 50 concurrent full-volume reads took 0.207 s.
- The HTTP API returned exact large integer days and fix-by dates. The large-day fixture checked weekday selection, a replay of an acknowledged plan after SIGKILL and after clean import, and a fresh plan on the next day.
- Literal and percent-encoded dot IDs resolved for deployments and advisories. Malformed UTF-8 returned 422 and left the highest accepted day unchanged.
- The plan-history test changed the selected deployment by varying prior slot counts. The same fresh next plan was produced on live state, after SIGKILL and after import. The restart command recorded exit code 137.
- Other independent checks covered competing errors, successful and refused retries, exposure lifecycle, pagination, plan legality, one plan per day, and state transfer.

The harness's Stage 1 log includes one pytest cache warning on the read-only kit mount. It also performed its automatic next-suite probe. The probe log was left unopened.

## Paired scoring

Each mode played three fresh 90-day quarters over isolated HTTP. The simulator's audits and the independent legality checks passed. The starting-mode sequence matched the literal §14 oracle for every day and the slowest scored request across both modes took 0.063 s.

| Seed | Starting loss | Improved loss | Estimated score |
| --- | ---: | ---: | ---: |
| 47659239399369 | 77,472,754 | 39,068,344 | 49.6 |
| 50525613250063 | 53,801,727 | 20,651,442 | 61.6 |
| 182634361115696 | 60,884,709 | 23,758,916 | 61.0 |

The mean estimate was **57.4**, with a total loss reduction of **108,680,488** across the three quarters. These were fresh sample quarters. Held judging inputs were outside this review.

The Plan Reviewer's supplemental host run used six further sample quarters on the same full revision. I checked the retained JSON against the report and recomputed all six scores. It records passes in both modes and a mean of **56.17**, with the improved planner ahead on every seed. The paired losses, per-operation latencies and load checks are in [held-out-f088560.json](../../plan-reviewer/held-out-f088560.json).

Evidence in this directory includes `commands.log`, `acceptance.log`, `run.json`, `comparison.json`, `start.json`, `best.json` and `shipped/report.json`.
