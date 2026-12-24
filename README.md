# Exercise tracker

A small web app for logging sets, body weight and calories. One container: Node, Fastify and SQLite.

    docker compose up -d --build
    docker compose exec app user add yourname

Then open http://localhost:8080. It's only reachable from this machine.

## Users

There is no sign-up page. Manage users from the command line:

    docker compose exec app user list
    docker compose exec app user add <username>
    docker compose exec app user passwd <username>
    docker compose exec app user rename <username> <new username>
    docker compose exec app user delete <username>

`passwd` also logs that user out everywhere. `delete` removes all their data.

New users start with a few exercise tags, which they can change on the Exercises page.

## Data

The SQLite database and the uploaded photos and videos (in `media/`) are in the
`exercise-tracker_data` volume. They survive restarts and rebuilds, but `docker compose down -v` deletes them.

## Development

Node 26 runs the TypeScript directly, so there is no build step. With Docker alone:

    docker run --rm -it -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD":/app -w /app node:26-alpine sh

Then, in that shell (or on any machine with Node 26 and npm):

    npm install
    npm test
    npm run typecheck
