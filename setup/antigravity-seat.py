#!/usr/bin/env python3
"""Start an Antigravity seat with a private HOME, passing its mandate as a system-prompt addition.
The server reads no instruction files, so this is how the seat gets its mandate.
Set the four values below, then point Band at this file as the seat's command."""
import json, os, subprocess, sys, threading
SEAT = "Plan Reviewer"
MANDATE = "/path/to/mandates/plan-reviewer.md"
SEAT_HOME = "/path/to/factory-seats/home"    # needs access to your login keychain
SERVER = "/path/to/agy_acp_server.par"       # the Antigravity server that Band Desktop installs
env = dict(os.environ, HOME=SEAT_HOME, DOCKER_CONFIG=os.path.expanduser("~/.docker"),
           GIT_AUTHOR_NAME=SEAT, GIT_COMMITTER_NAME=SEAT,
           GIT_AUTHOR_EMAIL="seat@factory.invalid", GIT_COMMITTER_EMAIL="seat@factory.invalid")
mandate = open(MANDATE).read()
p = subprocess.Popen([SERVER] + sys.argv[1:],
                     stdin=subprocess.PIPE, env=env)
def pump():
    for line in sys.stdin.buffer:
        try:
            m = json.loads(line)
            if m.get("method") in ("session/new", "session/load", "session/resume"):
                sp = m["params"].setdefault("_meta", {}).setdefault("antigravity", {}).setdefault("systemPrompt", {})
                sp["append"] = (sp.get("append", "") + "\n\n" + mandate).strip()
                line = json.dumps(m).encode() + b"\n"
        except (ValueError, AttributeError, KeyError, TypeError):
            pass
        try: p.stdin.write(line); p.stdin.flush()
        except BrokenPipeError: return
    p.stdin.close()
threading.Thread(target=pump, daemon=True).start()
import signal
for s in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP): signal.signal(s, lambda *_: p.terminate())
sys.exit(p.wait())
