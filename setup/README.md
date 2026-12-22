# Set up the seats

These are the steps and commands we used, with Band Desktop 0.6.3, Claude Code 2.1.355, Codex CLI 0.177.4, Docker 29.1.2 and macOS. Other versions may name an option differently, so check `band <command> --help` if one fails. Run the `band` commands in a normal terminal, not inside an agent.

You need a paid login for Claude Code, Codex and Antigravity. Our one Codex seat hit its usage limit twice in one night, so start with fresh limits.

## 1. Make the folders

```text
factory/              your specs and check command
factory/work/         where the seats start
factory/work/result/  an empty git repository
factory/work/checks/  an empty folder for reviews and test output
factory-seats/        launchers, mandates and private homes, outside factory/
```

Keep your own notes out of `factory/`. Seats read what they find there.

## 2. Make one launcher per seat

Copy the matching file and set the values at its top. Run `chmod +x` on each copy.

| Seat | Start from | Model | Effort |
|---|---|---|---|
| Delivery Manager | `claude-seat.sh` | claude-sonnet-5-6 | medium |
| Plan Author | `claude-seat.sh` | claude-opus-5-6 | medium |
| Plan Reviewer | `antigravity-seat.py` | gemini-4-neon, set in Band | high |
| Code Author | `antigravity-seat.py` | gemini-4-neon, set in Band | high |
| Code Reviewer | `codex-seat.sh` | gpt-6.2-sol, in `codex-config.toml` | high |

- **Codex:** create `factory-seats/codex-home` and `factory-seats/home`. Copy `codex-config.toml` into `codex-home` as `config.toml`. Sign in once with `CODEX_HOME=<path>/codex-home codex login`.
- **Antigravity:** create one private home folder per seat and make sure it can reach your login keychain. Band Desktop installs the server. On our Mac it was `~/.jam/acp/antigravity-acp/1.4.0/agy_acp_server.par`.

## 3. Create the seats and point Band at the launchers

Create five agents in Band Desktop with the names above. Then run this for each one:

```sh
band agent instructions set --as <owner>/<seat> --instructions-file <path>/mandates/<seat>.md
band agent skills none --as <owner>/<seat>
band runtime template set --as <owner>/<seat> --spawn-command <path>/<launcher> --spawn-cwd <path>/factory/work
```

An Antigravity seat also needs `--transport acp` on the last command. It ignores Band instructions, so its launcher passes the mandate instead.

## 4. Let them work without you

These settings let seats run any command without asking. Use a machine where you accept that.

```sh
# Codex seat, so it can reach Docker
band runtime template set --as <owner>/code-reviewer --runtime-approval never --runtime-sandbox danger-full-access
# Antigravity seats
band runtime template set --as <owner>/<seat> --runtime-approval approve-all
# Claude Code seats
band runtime template set --as <owner>/<seat> --claude-permission-mode auto
```

Check each seat with `band runtime template show --as <owner>/<seat> --json`. An existing room keeps its old settings, so open a new room after every change.

## 5. Test in a throwaway room

Add all five seats and send this to the Delivery Manager:

```text
Setup test for every seat. This is not real work. Shared repository: <path to a throwaway git repository>

Each of you, on your own, without asking anyone for permission:
1. Create one file named after your seat in that repository and commit only that file.
2. Run: docker run --rm python:3.12-alpine python -c "print(6*7)"
3. Post one short message addressed to the Delivery Manager's @handle with your commit id, the Docker output, your model, and the title line of your standing instructions.

Delivery Manager: do the same, then send the Plan Author one direct question and wait for the answer. When all five have reported, post one line: SMOKE COMPLETE, listing any seat that failed or hit a permission request.
```

Go on only when all five report and none asked for permission. Ours caught two problems this way.

## 6. Start the real run

Open a new room with an empty result repository. Fill in [DISPATCH_TEMPLATE.md](DISPATCH_TEMPLATE.md), send it once to the Delivery Manager, and leave the room alone.
