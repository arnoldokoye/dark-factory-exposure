#!/bin/sh
# Start a Claude Code seat with your login and none of your own instructions, skills or memory.
# Set SEAT, MODEL and EFFORT, then point Band at this file as the seat's command.
SEAT="Plan Author"; MODEL="claude-opus-5-6"; EFFORT="medium"
export CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 CLAUDE_CODE_DISABLE_CLAUDE_MDS=1 ENABLE_CLAUDEAI_MCP_SERVERS=false DISABLE_AUTOUPDATER=1
export GIT_AUTHOR_NAME="$SEAT" GIT_COMMITTER_NAME="$SEAT" GIT_AUTHOR_EMAIL="seat@factory.invalid" GIT_COMMITTER_EMAIL="seat@factory.invalid"
exec claude --model "$MODEL" --effort "$EFFORT" --setting-sources "" --strict-mcp-config --disable-slash-commands "$@"
