# Factory

Five AI seats in one Band room take a written spec and deliver a reviewed, tested service, stage by stage. One message starts the run. In the run you are judging, that dispatch was the only message a person sent.

Track: Exposure. Finished stages: 4 of 4. Final code commit from the seats: `a3c0926`. Room: [room.json](room.json).

## The seats

| Seat | Harness | Model | Effort | What it does |
|---|---|---|---|---|
| Delivery Manager | Claude Code | claude-sonnet-5-6 | medium | Hands out work, tracks open findings, accepts or stops each stage. Writes no code. |
| Plan Author | Claude Code | claude-opus-5-6 | medium | Turns the spec into a plan, then builds the part that makes decisions. |
| Plan Reviewer | Antigravity | gemini-4-neon | high | Checks the plan against the spec, then runs the tests and measurements. |
| Code Author | Antigravity | gemini-4-neon | high | Builds the service, the interface and the packaging. |
| Code Reviewer | Codex | gpt-6.2-sol | high | Reviews commits against the spec and tries to break them. |

The full standing instructions are in [mandates/](mandates/). They name no endpoint, field or rule from this challenge, so you can point them at another spec.

## Stand it up yourself

You need Band Desktop, Git, Docker, Python 3.12 or newer, and a login for each harness you use.

1. **Create five seats** in Band with the names above. Set each seat's harness, model and effort from its mandate header.
2. **Give each seat its mandate.** Claude Code and Codex seats take it as Band instructions. An Antigravity seat does not read them. Pass its mandate as a system prompt addition when its session starts (`_meta.antigravity.systemPrompt.append` on `session/new`).
3. **Start every seat clean.** Your own instruction files, skills and memory must not leak in. The next table shows how.
4. **Let the seats run commands without asking.** Set runtime approval to approve everything, and give Codex full access so it can reach Docker. Do this on a machine where you accept that risk. Change these settings before you create the room, because an existing room keeps its old ones.
5. **Make an empty result repository and an empty checks folder.** Give each seat its own Git name through environment variables, so `git log` shows who wrote what.
6. **Test in a throwaway room.** Ask each seat to reply to a mention, make a commit and run a container. If any seat asks you for permission, fix it now.
7. **Keep your own notes outside the workspace.** Seats read what they find there.
8. **Open a fresh room, send one dispatch, and leave.** Name the spec files, the paths, the check command, a time limit per stage and a hard stop.

| Harness | How to keep it clean |
|---|---|
| Claude Code | Start with `--setting-sources "" --strict-mcp-config --disable-slash-commands`. Set `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` and `ENABLE_CLAUDEAI_MCP_SERVERS=false`. |
| Codex | Give it a private `HOME` and a private `CODEX_HOME` that hold only the login. A private `CODEX_HOME` alone is not enough: Codex still loads skills from `~/.agents/skills`. Turn off apps, plugins, memories and multi-agent. |
| Antigravity | Give it a private `HOME` with access to the login keychain. |
| Band | Run `band agent skills none` for each seat. Band offered our seats 156 skills by default. |

[setup/README.md](setup/README.md) has the exact commands, launcher templates for all three harnesses, a test message and our dispatch as a template.

## How a stage runs

1. The Delivery Manager opens one spec and sends the full text to every seat.
2. The Plan Author writes a plan. The Plan Reviewer accepts it or returns it.
3. Two seats build at the same time behind an agreed interface. The Code Author builds the service. The Plan Author builds the decision part.
4. The Code Reviewer reviews one exact commit against the spec, including what the shipped checks do not ask.
5. Each finding goes to its owner and into the delivery ledger. The reviewer checks each fix.
6. The stage is final when that commit passes the shipped checks in isolated mode, passes review, and has a measured score. Only then does the next spec open.

## Design choices, and what they cost

- **Three model families.** A reviewer from another family is less likely to share the author's blind spots. It also spreads the work over three usage limits. The cost is three sets of setup and three ways to isolate a seat.
- **The strongest model does the planning.** The score depends on decisions, so Opus plans and builds the decision part. Cheaper models coordinate and build the rest.
- **The coordinator writes no code and reads little.** It acts on short reports. A coordinator that reads everything uses up its limit.
- **Review is binding.** The coordinator cannot overrule a rejection that cites the spec.
- **Correct first, better second.** The band freezes a correct version, then tries one improvement at a time against the same inputs.
- **Every seat has a stand-in.** If a seat goes quiet or hits a limit, a named seat takes its item with the full task. Nobody reviews their own work.

## Bad work it caught

**Code that passed every shipped check (stage 1).** Commit `0cbe56d` passed all 8 shipped checks in isolated mode. The Code Reviewer returned it at 1:17 AM with four findings. On a large, uneven data set, one plan took 9.234 seconds, and the spec allows 1 second. The Plan Author fixed the cause in `e132199`. The same case then took 0.103 seconds. The other findings were very large day numbers, unusual ids and invalid text encoding. The Code Author fixed those in `f088560`.

**A plan returned before the service was built (stage 3).** The Plan Reviewer returned the first plan at 2:55 AM with three blocking findings. One was a check order that would have given the wrong error. The revised plan was accepted at 3:18 AM.

**A search that could stop early and call the result complete (stage 3).** The planner's search has a step limit. The Code Reviewer simulated reaching it, and the rule checker accepted a plan that left slots unused. It did not show that real data reaches the limit. The Plan Author fixed it in `9f9f938`: the check now reports such a plan as unproven, and the planner tries to fill the free slots.

| Stage | What was caught | Who caught it | Result |
|---|---|---|---|
| 1 | Past plans never reached the planner | Plan Author | Fixed in `31e5ad8` |
| 1 | The slow plan and three input errors above | Code Reviewer | Fixed in `e132199` and `f088560` |
| 2 | Slowest plan at 0.728 s, close to the 1 s limit | Measured by the Code Reviewer, raised by the Plan Author | 0.288 s in `123b228` |
| 3 | Three blocking plan findings | Plan Reviewer | Settled in the revised plan |
| 3 | The step-limit problem above | Code Reviewer | Fixed in `9f9f938` |
| 4 | Export took 2.4 s at the largest size | Plan Author | 0.49 s in the container, `a3c0926` |

## Results

The score is the share of the starting policy's loss that our planner removes. A score of 0 matches the starting policy. These are our own estimates on simulator seeds the seats kept aside. The judges use their own.

| Stage | Accepted commit | Shipped checks, isolated | Held-out score | Worst quarter | Time |
|---|---|---|---|---|---|
| 1 | `f088560` | 8/8 | 56.2 (6 quarters) | 48.7 | 35 min |
| 2 | `123b228` | 8/8, 12/12 | 64.4 and 58.8 (two reviewers) | 35.7 | 1 h 16 min |
| 3 | `9f9f938` | 8/8, 12/12, 6/6 | 75.6 (9 quarters) | 65.0 | 2 h 10 min |
| 4 | `a3c0926` | 8/8, 12/12, 6/6, 6/6 | 77.5 (16 quarters) | 66.5 | 1 h 51 min |

Stage 2 was scored on `1d5fc3b`, and its worst quarter came from the 58.8 sample. The accepted commit makes the same plans faster. No completed held-out quarter did worse than the starting policy. One stage 2 quarter first failed when a write took over 1 second. It scored 77.0 when run again on a fresh database, and the 58.8 average uses that second result.

## Time and cost

**Time:** 5 h 52 min 32 s from the dispatch (00:58:52 ET) to the final report (06:51:24 ET), from the message times in room.json.

| Model | Seat | Input | Cache writes | Cache reads | Output | List price |
|---|---|---|---|---|---|---|
| claude-opus-5-6 | Plan Author | 558 | 1,354,917 | 54,331,169 | 413,838 | $29.98 |
| claude-sonnet-5-6 | Delivery Manager | 746 | 327,549 | 57,226,259 | 68,371 | $7.72 |
| gpt-6.2-sol | Code Reviewer | 819,489 | 0 | 75,367,908 | 158,199 | $10.76 |

The three measured seats come to about $48.46. This is an estimate from [usage.json](usage.json), Anthropic's published prices with one-hour cache writes, and the OpenAI prices in the event harness. The seats ran on existing subscriptions, so we paid nothing extra.

The two Antigravity seats are missing from that total. `harness usage` does not read their logs, and we have no token count for them, so $48.46 is a lower bound. As a rough guide, the room shows about 178 active minutes for the Plan Reviewer and 100 for the Code Author. That adds up the gaps under five minutes between a seat's room entries.

| Seat | Messages | Tool calls | Commits |
|---|---|---|---|
| Delivery Manager | 39 | 255 | 3 |
| Plan Author | 31 | 343 | 17 |
| Plan Reviewer | 22 | 529 | 0 |
| Code Author | 12 | 354 | 5 |
| Code Reviewer | 14 | 377 | 0 |

## What broke during the run, and how it recovered

| Time (ET) | Problem | What the factory did |
|---|---|---|
| 1:52 | Code Reviewer reached its usage limit | The Delivery Manager did not see the limit. It noticed the silence at 2:24 and asked for a verdict, and the review resumed |
| 2:26 | A provider safety filter ended the review turn | The Delivery Manager asked again at 2:41, and the reviewer approved the commit |
| 3:15 | The plan revision had stalled | The Code Author took it over and finished in about two minutes |
| 3:36 | Code Author lost its connection | It resumed with its uncommitted work intact |
| 3:48 | Plan Reviewer reached its usage limit | The Code Reviewer covered its checks |
| 4:07 | Code Reviewer reached its limit again | At 4:23 the Delivery Manager gave the stage 3 review to the Plan Reviewer |
| 5:14 | Code Author and Code Reviewer did not answer two requests | The Plan Author built stage 4 and the Plan Reviewer reviewed it |

Nobody stepped in for any of these, and I was asleep during the 5:14 takeover. Stand-ins kept the run moving, but stage 4 was built by one seat and reviewed by one other. The 1:52 stall also lasted longer than the mandate allows before a takeover. The factory works best when all five seats last the night, so check your usage limits before you start.

## What went wrong

**The first run was stopped from outside.** I sent the first dispatch at 00:27. Codex usage went from 27% to 45% of its five-hour limit in 11 minutes, and it would have run out during the night. My assistant stopped that run at 00:41, before any commit. Before starting again, I moved the coordinator to a smaller model and the Code Author to Gemini. I also revised the mandates: two seats now build in parallel, stalled seats have stand-ins, a reviewer's rejection is binding, and scores are measured on held-out data. The run you are judging started from zero in a new room and a new repository, with the same dispatch.

**I left my operator notes in the shared workspace.** The Delivery Manager read them 14 seconds after the dispatch. They covered logistics: why the first run was stopped, seat settings, usage limits and file locations. They contained no design, code, scores or later-stage requirements. The full text is in [evidence/operator-notes-read-by-delivery-manager.txt](evidence/operator-notes-read-by-delivery-manager.txt). Next time, keep your notes outside the workspace.

**A test room prevented a stalled night.** In a short test before launch, the Gemini coder asked a person for permission to run a command. We changed the setting before the real run.

**The band broke one of its own rules.** The Plan Author committed two stage 3 planner changes before the revised plan was approved. The Delivery Manager noticed at 3:06 AM and had code review cover them.

## Known gaps

- The Code Reviewer, our only GPT seat, tested stage 3 but reached its limit before giving a verdict. It did not review stage 4. The Plan Reviewer, a Gemini seat, approved both.
- On artificial, very dense dependency sets, stage 3 plans took 0.9 to 1.4 seconds on a cold start. The limit is 1 second. Stages 3 and 4 may also leave slots unused there without proving that nothing fits. The service logs this.
- Importing the largest stage 4 history took 8.8 of the 10 seconds allowed.
- The largest 180-day held-out test for stage 3 did not finish.
- The slow stage 2 write above was never explained. It did not happen again.

## What I would try next

- Let two seats write competing decision methods and keep the one that measures better.
- Plant known bugs in a copy of the code and count how many the reviewer finds.
- Track each seat's usage limit, so the Delivery Manager can move work before a seat stops.
