# Exposure — Stage 2

Self-contained HTTP service and operations dashboard built on Node 22 (`node:22.16-alpine`) with zero external dependencies and SQLite WAL persistence.

Supports multi-ecosystem packages (`plain`, `wren`, `heron`, `crane`), shared-slot planning, yanked releases (`POST /yanks`), deployment freezes (`POST /freezes`), Stage-1 export upgrades (`POST /_test/import`), and a bundled operations dashboard (`GET /dashboard`).

## Build and Run (Docker)

From this directory (`stage-2/`):

```sh
docker build -t exposure-stage-2 .
docker run --name exposure-stage-2 -p 8080:8080 -e PORT=8080 exposure-stage-2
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
