# Exposure Stage 1 baseline review

**Returned revision:** `0cbe56df139e1d059a796201cf1637c9e8fe0c46`, built from Git's committed Stage 1 tree. Its parent is `efa4022fe9966867c7f888409309ed397b41a4e4`. The branch history and mode listing show separate author commits and regular files only. The Dockerfile builds a self-contained Node 22 service with SQLite state in the container filesystem.

| Check | Exit | Observed result |
| --- | --- | --- |
| Code Author's retained shipped log and report | 0, as reported | 8/8 Stage 1 checks, same revision, isolated mode |
| `baseline-0cbe56d` independent acceptance | 1 | Ordering, retries, lifecycle, plan legality, 50-way concurrency, SIGKILL, clean import and balanced full volume passed. Large-day acceptance failed. |
| `boundaries-0cbe56d` focused acceptance | 1 | A large accepted day produced a rounded fix-by date. Dot IDs failed routing. Malformed UTF-8 was accepted. |
| `skewed-0cbe56d` full-volume acceptance | 1 | A valid concentrated dataset caused a 9.234 s plan response. |
| `score-sample-0cbe56d-r2` seed 101 | 0 | The independently audited HTTP play reproduced losses of 60,511,049 for start and 31,491,059 for best. The estimated score was 48.0. |

The balanced fixture opened 180,000 exposures. Its plan took 0.267 s, and the slowest of 50 simultaneous reads took 0.097 s. A forced restart returned Docker exit 137, and retained success and refusal replays survived both restart and clean import.

## Findings

1. **High, §2.** `skewed_volume` uses 2,901 releases and all 600 advisories on one package, 99 other packages with one release each, and 300 deployments. The day-179 plan took 9.234 s against a 1 s limit. Share or bound per-package evaluation and reproduce the check within 1 s.
2. **High, §§1, 3, 9.** `exact_fix_by` opens a severity-70 exposure on accepted day 9007199254740989. The service reports fix-by day 9007199254741020, and exact arithmetic gives 9007199254741019. `exact_days` shows a 422 for a larger valid day. Preserve exact day values in parsing, state, arithmetic, HTTP JSON and replay.
3. **Medium, §§3, 7–8.** `path_ids` creates deployments and advisories with `.` and `..`. Their GETs and scans return 404 or 405 under literal and percent-encoded requests. Match raw path segments and decode the ID once.
4. **Medium, §4.** `malformed_utf8` sends a malformed UTF-8 JSON token-update body. The service returns 200 and accepts the state change. Reject malformed UTF-8 before parsing.

The shipped report records an automatic next-stage probe from repository-mode invocation. Only the Stage 1 evidence was read. Scope the final shipped check using `--build <exact-stage-1-tree> --stages 1 --mode isolated`.
