# Stage 4 planner: measurements

Score = share of the starting policy's loss removed (%). Offline day loop `lab/sim.mjs`; loss equals the kit's `World` on std-interrupted-1 and std-shared-1 (`best`). Seeds 1-3 for choosing, 101-103 for confirming, four profiles each.

| Version | seeds 1-3 (12 quarters) | paired gain (se) |
|---|---|---|
| Stage-3 planner + acceptances | 66.10 | - |
| + chance still needed | 69.25 | +3.14 (0.61) |
| + chance carried out (committed, 8297876) | 69.67 | +3.57 (0.60) |

Confirmed on seeds 101-103: 76.77 -> 79.37, +2.60 (0.26), 12 of 12 higher.

**What perfect knowledge would add** (seeds 1-3, over the base): done or not +3.34 (0.60); team outages +1.14 (0.62), all of it in `interrupted`; both +4.40 (0.67); also knowing each single failure in advance +6.75 (0.80), which no planner can.
**Rejected:** better guesses at late exploit flags. Even perfect knowledge of them gives +0.19 (0.19).

## Service candidate ff6740d
- Offers are indexed by slot in `takeBest`: 1,080 plans identical to 8297876; largest plan (180,000 open exposures, 1,000 slots) 1.06 s -> 0.61 s over HTTP on the Mac.
- `lab/volume.mjs` (300 deployments, 30 packages, 600 advisories, 180 days, late scans everywhere): pages 13 ms, summaries 115 ms at most, scans 10 ms, import 5.6 s, export 2.4 s (0.34 s from the export commit on, 67 MB).
- `lab/playq.py` seed 5, best, four profiles: kit audit passed, loss equal to the offline loop.
- `lab/upgrade.mjs`: 40 days on the real stage-3 service, imported; 1,465 replies repeated exactly, also after kill -9.
