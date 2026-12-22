# Delivery ledger
## Stage times
- Stage 1: started 00:59 ET (handoff sent 00:59:48). Deadline 02:45.
## Decisions
## Defects (stage | found by | how | requirement | fix commit | recheck)
## Measurements
- 01:05 Plan r1 APPROVED by Plan Reviewer (checks/stage-1/plan-reviewer/review-r1.md). D1: pre-key failures do not consume Idempotency-Key; later refusals are stored.
- 01:12 Planner efa4022 (Plan Author). Offline estimate: best removes 54.3% of start loss, 12 seeds (not yet over HTTP).
- 01:15 Candidate 0cbe56d (Code Author + planner efa4022). Author evidence: isolated 8/8 checks/stage-1/code-author-isolated-1; full-volume max <200ms. Under Code Reviewer review.
- 01:15 1 | Plan Author | HTTP run | §13 history / planner input: 0cbe56d omits plans to makePlan | fix: pending (Code Author) | recheck: pending
- Measurement: seed 101 HTTP, start 60511049 vs best 31491059 = 48.0 (0cbe56d, host).
- 01:15 plans-input defect fixed in 31e5ad8 (unit continuity test). Candidate is now 31e5ad8; awaiting Code Reviewer.
- 01:16 seed 101 HTTP on 31e5ad8: 48.6, slowest 120 ms (Plan Author).
- 01:18 Code Reviewer RETURNED 0cbe56d. Evidence checks/stage-1/code-reviewer/.
  1 | D1 planner 9.2s on skewed volume | §2 1s | owner Plan Author | open
  1 | D2 days above 2^53 inexact/refused | §3 | owner Code Author | open
  1 | D3 ids "." ".." unroutable | §3/§7-8 | owner Code Author | open
  1 | D4 invalid UTF-8 accepted on /tokens | §4 | owner Code Author | open
- 01:21 D1 fixed e132199; reviewer recheck 0.103s (planner-delta-e132199).
- 01:28 D2 D3 D4 fixed f088560 (32/32 unit, host acceptance 10/10); reviewer recheck pending.
- 01:31 Code Reviewer APPROVED f088560: isolated shipped 8/8, independent 14/14, D1-D4 rechecked. Scores 3 seeds: 77472754->39068344, 53801727->20651442, 60884709->23758916; mean 57.4. Evidence checks/stage-1/code-reviewer/final-f088560/review.md. Pending: RUN.md clean start + held-out (Plan Reviewer).
- 01:34 STAGE 1 FINAL ACCEPTED: f088560 (started 00:59). Held-out 6 quarters mean 56.17, worst 48.7, losses 0 (plan-reviewer/held-out-f088560.md). RUN.md build+start from git archive: pass (checks/stage-1/run.log). Stage 2 started.
- 01:39 Stage 2 plan r1 APPROVED (checks/stage-2/plan-reviewer/review-r1.md).
- 01:43 Stage 2 planner 7a85075 (commit message score 65.4 is wrong; correct offline 62.9).
- 01:52 Stage 2 candidate 1d5fc3b; author evidence: isolated s1 8/8, s2 12/12 (checks/stage-2/code-author-isolated-s1s2). Under review.
- 01:54 Stage 2 HTTP 1d5fc3b host: seed101 61.2, seed102 64.0, largest seed7 66.9; 85ms alone.
- 01:58 Plan Reviewer PASS on 1d5fc3b (versions/slots/dashboard; checks-1d5fc3b.md). DM viewed desktop screenshot: presentable.
- 01:59 Dashboard polish (next time dashboard.js is edited): 2-col KPI cards on phone; no 'Fleet view closed' on first wrong token; slim token panel after open.
- 02:42 Code Reviewer APPROVED 1d5fc3b (gate 02:25 s1 8/8 s2 12/12; 17 API groups; scores 63.2 mean: 52065389->18822505, 45616370->19159600, 58835045->18871097). DM RUN.md start pass (checks/stage-2/dm-runmd/run.log). Awaiting held-out.
- 02:47 Decision: take planner speed-up before closing stage 2 (1d5fc3b balanced 180k plan 0.728s of 1s). Delta recheck by 03:05, else revert to 1d5fc3b.
- 02:48 Held-out on 1d5fc3b (Code Reviewer): 6 pairs mean 64.4, all improved (held-host-1d5fc3b/report.md). 123b228 plans identical; latency recheck pending.
- 02:49 Plan Reviewer held-out 1d5fc3b mean 58.8, 0 losses. One >1s scan timeout on host macOS (6th quarter, synchronous=FULL, other load); not reproduced on fresh DB. Carry to stage 3: check write latency / fsync cost.
  2 | O1 intermittent >1s write on host | §2 | Code Author (stage 3) | open-observation
- 02:50 STAGE 2 FINAL ACCEPTED: 123b228 (started 01:34). Gate s1 8/8 s2 12/12; delta recheck balanced 180k plan 0.288s (speed-123b228/review.md); RUN.md start pass. Scores (parent 1d5fc3b, identical plans): reviewer held-out mean 64.4, plan-reviewer 58.8. Stage 3 started.
- 02:55 Stage 3 plan r1 RETURNED (3 blocking; review-r1.md). Plan Author to revise.
- 03:06 Process note: planner commits e8e1418, eba6cdd landed before plan r2 approval; asked for r2 now. Planner will be covered by code review.
- 03:15 Takeover: plan r2 addendum moved from Plan Author (silent since 02:52 on plan) to Code Author.
- 03:18 Stage 3 plan r2 ACCEPTED (review-r2.md). Code Author building.
- 03:37 Incident: Code Author session error 03:36 (WS 1011); uncommitted stage-3 work intact; asked to resume. Planner at 613196e.
- 03:44 Stage 3 planner 4a9aaec: offline 79.3% mean over 12 quarters/3 profiles. Risk: adversarial worst case ~1.1s; reviewer to time in container. requires map still to be wired by Code Author.
- 03:47 Stage 3 candidate 4a9aaec (service fff87b3). Deviation from plan finding-2 contract: no slot-cost deepening/status; step limit logged (Plan Reviewer to rule).
- 03:48 Takeover: Plan Reviewer usage limit (resets ~04:25); Code Reviewer covers its stage-3 checks.
- 03:58 Code Author silent since ~03:47; idle container ca-stage3-latency-check left running (not mine to stop). Reviewer proceeds beside it.
- 04:23 Takeover: Code Reviewer silent since ~04:00; stage-3 review given to Plan Reviewer. Code Reviewer host scores on 4a9aaec: standard 67.3, shared 75.3, staggered 78.8 (all audited).
- 04:30 Cap finding fix 9f9f938 (Plan Author). Review on 9f9f938 assigned to Plan Reviewer.
- 05:00 STAGE 3 FINAL ACCEPTED: 9f9f938 (started 02:50). Plan Reviewer APPROVE (stage-3/plan-reviewer/review-9f9f938.md): gate s1 8/8 s2 12/12 s3 6/6; RUN.md + SIGKILL pass; held-out 9 quarters mean 75.6, worst 65.0; spot 81.4. Known limits: synthetic adversarial plans 0.9-1.4s cold; rare unproven underfilled plan logged; 180d largest held-out not finished. Stage 4 started.
- 05:14 Stage 4 plan r1 ACCEPTED. Takeovers: Code Author and Code Reviewer silent (no S4 receipt after two asks); Plan Author builds all of stage 4, Plan Reviewer reviews.
- 05:29 Stage 4 candidate ff6740d (Plan Author). Ruling: export is under the 1s limit; 2.4s at largest volume is a defect (4 | Plan Author | own measurement | stage-1 §2 | open).
- 05:32 Export fixed a3c0926 (2.4s -> 0.34s at largest volume). Under review by Plan Reviewer.
- 06:51 STAGE 4 FINAL ACCEPTED: a3c0926b11909a84bf9604882e8797c58eddd591 (started 05:02). Plan Reviewer APPROVE (stage-4/plan-reviewer/review-a3c0926.md): gate stages 1-4 pass; held-out 16 pairs mean 77.5 worst 66.5; RUN.md start re-verified by DM (stage-4/dm-runmd/run.log). All four folders claim their stage (final-all-a3c0926/summary.json).
  Export defect fixed: 2.4s -> 0.49s in container (a3c0926).
- Decision: no further score tuning; a change would need a new review and earlier tuning had plateaued.
- Not done by this run: README.md, FACTORY.md, mandates/, room.json (harness check lists them).
