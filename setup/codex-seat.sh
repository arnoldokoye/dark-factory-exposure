#!/bin/sh
# Start a Codex seat with a private HOME and CODEX_HOME.
# First put your Codex login in $SEATS/codex-home, and copy codex-config.toml there as config.toml.
SEAT="Code Reviewer"; SEATS="$HOME/factory-seats"
export CODEX_HOME="$SEATS/codex-home" DOCKER_CONFIG="$HOME/.docker"
export GIT_AUTHOR_NAME="$SEAT" GIT_COMMITTER_NAME="$SEAT" GIT_AUTHOR_EMAIL="seat@factory.invalid" GIT_COMMITTER_EMAIL="seat@factory.invalid"
export HOME="$SEATS/home"
exec codex "$@"
