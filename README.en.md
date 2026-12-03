# afk-factory

[日本語](./README.md) | English

A self-built, fully local software factory that keeps development moving while you are away from your desk.
It is written in Bun + TypeScript and runs the server and the admin UI in a single process.

## Requirements

- [mise](https://mise.jdx.dev/) (pins the Bun and gitleaks versions in `mise.toml`)

## Setup

```bash
mise install
bun install
bunx lefthook install
```

`lefthook install` sets up Git hooks.
On every commit, they run formatting, linting, the dependency check, and secret scanning.
On every push, they run the type check.

## Running

```bash
bun dev    # development server (with hot reload)
bun start  # production mode
```

The server listens on `127.0.0.1` only.

- `bun dev` listens on `http://localhost:23501` in the main checkout
- `bun dev` listens on the first free port from 23502 to 23509 in a git worktree
- `bun dev` in a worktree prints the URL it picked at startup
- `bun start` listens on `http://localhost:23500`
- Set the `PORT` environment variable to change the port. It takes priority in both the main checkout and a worktree
- If the port is in use, the server stops instead of moving to another port

## Where data lives

Data such as work items is stored in a SQLite database.

- `bun start` keeps its database at `~/.local/share/afk-factory/afk-factory.db`
- `bun dev` uses `data/afk-factory.dev.db` in the repository
- The development database is separate from the one you use day to day
- You can recreate the development database with `bun run db:reset`
- Set the `DATABASE_PATH` environment variable to change the location

See [docs/database.en.md](./docs/database.en.md) for the details.

## Development

Check commands and implementation guidelines are in [CLAUDE.md](./CLAUDE.md) (Japanese).
Run every check listed there before finishing a change.
