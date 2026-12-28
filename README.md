# Thrive

A small web app for logging sets, body weight, calories, temporary activities and notes. One container: Node, Fastify and SQLite.

    ./start
    docker compose exec app user add yourname

Then open http://localhost:8080. It's only reachable from this machine.

## On a server

`compose.prod.yaml` is for a server with a reverse proxy, such as Caddy, on an external Docker network named
`proxy`. The app publishes no ports, and the proxy reaches it at `health-agent:8080`.

    git clone https://github.com/chyld/health-agent.git && cd health-agent
    ./start
    docker compose exec app user add yourname

`start` turns on `compose.prod.yaml` if it finds the `proxy` network, by adding `COMPOSE_FILE` to `.env`.

In the Caddyfile:

    health-agent.example.com {
            encode zstd gzip
            reverse_proxy health-agent:8080
    }

To update: `git pull && ./start`

## Users

There is no sign-up page. Manage users from the command line:

    docker compose exec app user list
    docker compose exec app user add <username>
    docker compose exec app user passwd <username>
    docker compose exec app user rename <username> <new username>
    docker compose exec app user delete <username>

`passwd` also logs that user out everywhere. `delete` removes all their data.

Exercises can have one tag each, from a fixed list in `src/tags.ts`.

## Agents

AI agents can log sets, daily values, activities and notes, and read your exercises, activities, tags, plans, history and calendar,
through the MCP server at `/mcp`. They go by your time zone, which is taken
from your browser unless you pick one on your profile page. Give each agent its own token, on your
profile page (click your username) or from the command line:

    docker compose exec app user agent-add <username> <agent name>
    docker compose exec app user agent-list
    docker compose exec app user agent-remove <username> <agent name>

In the agent, add a custom MCP server (or "connector") with:

- URL: `https://<your domain>/mcp`
- Header: `Authorization: Bearer <token>`

The server tells the agent how to use it, so it needs no other setup. Anyone with the token can read and add
entries, so only use it over HTTPS. Changing a password doesn't affect agents.

## Data

Everything is in the `data` folder: the SQLite database and, in `data/media`, the uploaded photos and videos.
It survives restarts, rebuilds and `docker compose down`. Git ignores it. It includes agent tokens, so keep it private.

To back it up, stop the app first so the copy is complete:

    docker compose stop
    cp -a data ~/health-agent-backup
    docker compose start

### Starting over

This deletes every user, their entries and their files, and can't be undone:

    docker compose down
    rm -rf data
    ./start
    docker compose exec app user add yourname

## Development

Node 26 runs the TypeScript directly, so there is no build step. With Docker alone:

    docker run --rm -it -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD":/app -w /app node:26-alpine sh

Then, in that shell (or on any machine with Node 26 and npm):

    npm install
    npm test
    npm run typecheck
