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

The server listens on `127.0.0.1` only. Set the `PORT` environment variable to change the port (default: 3000).

## Development

Check commands and implementation guidelines are in [CLAUDE.md](./CLAUDE.md) (Japanese).
Run every check listed there before finishing a change.
