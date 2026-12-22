# Exposure — Stage 4

Self-contained HTTP service and operations dashboard built on Node 22 (`node:22.16-alpine`) with zero external dependencies and SQLite WAL persistence (`PRAGMA synchronous = FULL`).

Supports multi-ecosystem packages (`plain`, `wren`, `heron`, `crane`), release dependency requirements (`requires`), top-level exposure attribution (`via`), coordinated set-upgrade planning (Rules 3 & 4), historical point-in-time queries (`as_of` on `/deployments/{id}`, `/exposures`, and `/summary`; `known` on the last two), amended and withdrawn advisories, exploits flagged late (`since`), scans up to 14 days late, accepted risk (`POST /acceptances`), Stage-1 to Stage-4 export imports (`POST /_test/import`), and a bundled operations dashboard (`GET /dashboard`).

## Build and Run (Docker)

From this directory (`stage-4/`):

```sh
docker build -t exposure-stage-4 .
docker run --name exposure-stage-4 -p 8080:8080 -e PORT=8080 exposure-stage-4
```

Wait until ready:

```sh
curl -fsS http://127.0.0.1:8080/health
```

Open the operations dashboard in a browser:

```
http://127.0.0.1:8080/dashboard
```

State is stored in `/data/exposure.db` inside the container filesystem and survives `docker kill -s KILL` followed by `docker start`.

### Configuration

- `PORT`: TCP port to listen on (default `8080`).
- `DATA_DIR`: Directory for `exposure.db` (default `/data`).
- `PLANNER`: Planner policy selector, `best` (default) or `start`.

## Local Development and Tests

Requires Node 22.13+ (tested on Node 22.16.0):

```sh
node --no-warnings --test test/*.test.js
```

To start locally without Docker:

```sh
DATA_DIR=./.local-data PORT=8080 node --no-warnings src/server.js
```
