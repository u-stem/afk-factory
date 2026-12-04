# afk-factory

[日本語](./README.md) | English

A self-built, fully local software factory that keeps development moving while you are away from your desk.
It is written in Bun + TypeScript and runs the server and the admin UI in a single process.

## Requirements

- [mise](https://mise.jdx.dev/) (pins the Bun, gh, and gitleaks versions in `mise.toml`)
- A GitHub account
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code) (only to run work items with the agent)

## Setup

```bash
mise install
gh auth login
bun install
bunx lefthook install
```

`mise install` also installs `gh` ([GitHub CLI](https://cli.github.com/)).
`gh auth login` signs you in to GitHub.
When you register a GitHub repository to a product, the factory uses `gh` to check that it can read the repository.
Authentication is left to `gh`, so the factory holds no secrets.

`lefthook install` sets up Git hooks.
On every commit, they run formatting, linting, the dependency check, and secret scanning.
On every push, they run the type check.

## Running

```bash
bun dev    # development server (with hot reload)
bun start  # production mode
```

The server listens on `127.0.0.1` only.

- `bun start` listens on `http://127.0.0.1:23500`
- `bun dev` listens on `http://127.0.0.1:23501` in the main checkout
- `bun dev` listens on the first free port from 23502 to 23509 in a git worktree
- Set the `PORT` environment variable to listen on that port in every case

When the port is in use:

- `bun start` stops if 23500 is in use
- `bun dev` in the main checkout stops if 23501 is in use
- `bun dev` in a worktree stops only if all of 23502 to 23509 are in use
- With `PORT` set, it stops if that port is in use

## Where data lives

Data such as work items is stored in a SQLite database.

- `bun start` keeps its database at `~/.local/share/afk-factory/afk-factory.db`
- `bun dev` uses `data/afk-factory.dev.db` in the repository
- The development database is separate from the one you use day to day
- You can recreate the development database with `bun run db:reset`
- Set the `DATABASE_PATH` environment variable to change the location

See [docs/database.en.md](./docs/database.en.md) for the details.

The folders for the agent's work are kept apart from the database.

- `bun start` uses `repos/` and `runs/` under `~/.local/share/afk-factory/`
- `bun dev` uses `repos/` and `runs/` under `~/.local/share/afk-factory-dev/`
- `bun dev` keeps `repos/` and `runs/` outside the repository, so that commands in a run do not walk up into the afk-factory folder
- `repos/` holds the clones of the repositories the agent works on
- `runs/` holds, for each run, the worktree, the record of the agent's output, and the diff
- Set the `AFK_FACTORY_DATA_DIR` environment variable to change the folder that holds these two
- At every start, `repos/` and `runs/` are set to be readable and writable by their owner only (0700)
- The Claude login is always kept at `~/.local/share/afk-factory/claude/`
- If the `XDG_DATA_HOME` environment variable is set, it is used instead of `~/.local/share`

## Running work items with the agent

The factory has the agent (`claude -p`) work through the waiting work items one at a time, from the top.

- One work item becomes one pull request in one repository
- A work item whose repository is not decided is not started
- The agent commits to a work branch
- The branch name comes from the kind and the number of the work item (for example `feature/afk-12`)
- If a branch with that name already exists in the clone or on origin, the factory moves on to a free suffix such as `-2` or `-3`
- The factory runs the check commands and has the agent fix any that fail
- Once the checks pass, the factory pushes, opens a pull request, and moves the work item to in review
- The factory's push does not run the repository's git hooks (such as a `pre-push` that runs tests)
  - What runs before the push are the check commands in `.afk-factory/config.json`
- The factory checks the pull requests in review every five minutes
- A merged pull request marks the work item done, and one closed without merging marks it canceled

### Login

The agent runs with a Claude login kept in a folder only the factory uses.
Your usual Claude setup (skills, MCP, hooks, CLAUDE.md, memory) is not used.
Log in once with this command:

```bash
CLAUDE_CONFIG_DIR=~/.local/share/afk-factory/claude claude auth login
```

- If you set `XDG_DATA_HOME`, replace `~/.local/share` with its value
- The login expires
- When it does, log in again with the same command
- Pushing and opening pull requests use your `gh` login
- The factory does not start work while `gh` is logged out
- While `gh` is logged in, the factory checks that login every five minutes

### Repository config

Commit a `.afk-factory/config.json` to each repository the agent works on.

```json
{
  "setup": ["bun install --frozen-lockfile"],
  "checks": [
    { "name": "lint", "run": "bunx oxlint --deny-warnings" },
    { "name": "test", "run": "bun test" }
  ],
  "prTemplate": ".github/pull_request_template.md",
  "protectedPaths": ["infra/**"]
}
```

| Key              | Content                                                                   | Required |
| ---------------- | ------------------------------------------------------------------------- | -------- |
| `setup`          | Commands to run in order inside the worktree before the work starts       | No       |
| `checks`         | Check commands: one or more pairs of a name and a command, in run order   | Yes      |
| `prTemplate`     | Path, from the repository root, of the template for the pull request body | No       |
| `protectedPaths` | Paths (globs) whose changes mark the pull request for a human review      | No       |

- The factory reads this file from the default branch at the time the work starts
- Work items in a repository without this file, or with a file of the wrong shape, are not started
- The file is read again once the default branch moves on
- A repository that cannot start for lack of this file is checked at most once every three minutes
  - It is checked without waiting when another work item in the same repository has not been checked yet
- Without `prTemplate`, the factory looks in the standard places such as `.github/pull_request_template.md`
- If there is none, the factory's default template is used
- Add the files the checks create (coverage, build output, and so on) to `.gitignore`
  - Files left in the working tree count as uncommitted changes
- Processes that a `setup` or `checks` command leaves in the background are stopped when that command ends
  - Start and stop a server the checks need within the same command

### Tool versions

- The agent, `setup`, and `checks` use the tool versions the repository's mise config asks for
- A `mise.toml` with `[env]` is read too
- Tools installed with mise are found through the mise shims
- Put the shims folder on your `PATH`
- Tools that the repository's `mise.toml` does not list use the versions in your global mise config
- Install the versions the repository asks for beforehand with `mise install`, so that `checks` can use them

### Auto run

Auto run is off by default.

- Turn it on and off with the "自動進行を始める" and "自動進行を止める" button at the bottom of the sidebar
- You can also toggle it with "自動進行を始める" and "自動進行を止める" in ⌘K (Ctrl+K)
- "自動進行を止める" only stops new work items from starting
- A run already in progress continues
- The line under the button shows the current state (the running work item, the reason it is waiting, or a login problem)

Change the other settings in the "エージェント" (agent) section of the settings screen (`/settings`).

- You can change the time and spending limits for one work item, the usage threshold for new work, and the review backlog limit
- Each row saves with its own "保存" (save) button
- The "ログイン" (login) row shows the state of the claude login
- When you need to log in, that row shows the login command with a button to copy it

You can also change the same settings with `PATCH /api/factory/settings`.

| Key                     | Content                                                                           |
| ----------------------- | --------------------------------------------------------------------------------- |
| `autoRun`               | Whether to run work items automatically                                           |
| `timeLimitMinutes`      | Time limit for one work item (minutes)                                            |
| `budgetUsd`             | Spending limit for one work item (US dollars)                                     |
| `usageThresholdPercent` | No new work starts once the usage of the five-hour Claude window reaches this (%) |
| `reviewBacklogLimit`    | No new work starts once this many work items are in review                        |

- Only the keys you send change
- `GET /api/factory` returns the current settings and state
- The usage threshold leaves some of the window for you when you are back at your desk
- The review backlog limit keeps pull requests from piling up faster than people can review them
- The spending is an estimate at API prices
- The agent runs within your Claude subscription
- A failed or canceled work item goes back to waiting with `POST /api/work-items/<ID>/retry` (body `{}`)

### Extensions

The instructions, skills, MCP servers, subagents, and settings passed to the agent are called "extensions".
They are built by layering stages from the broadest to the narrowest.

| Stage                 | Where it lives                                       |
| --------------------- | ---------------------------------------------------- |
| Factory defaults      | Bundled with afk-factory                             |
| Repository extensions | Files committed to the repository the agent works on |

These files are read as repository extensions:

- The root `CLAUDE.md`
- Skills that have `.claude/skills/<name>/SKILL.md`
- Subagents at `.claude/agents/<name>.md`
- `mcpServers` in `.mcp.json`
- `permissions.allow` and `permissions.deny` in `.claude/settings.json`

They are layered as follows:

| Kind                           | How it is layered                                                           |
| ------------------------------ | --------------------------------------------------------------------------- |
| Instructions (CLAUDE.md)       | Joined from broadest to narrowest, with a note to prefer the narrower stage |
| Skills, MCP servers, subagents | With the same name, the narrower stage's one replaces the other             |
| Permission rules               | The union of all stages. Deny wins                                          |

- Preferring the narrower instructions is a request to the model, not a guarantee
- Nested `CLAUDE.md` files (such as `sub/CLAUDE.md`) are not read
- Only `permissions.allow` and `permissions.deny` are read from `.claude/settings.json`. Hooks, `env`, `model`, and the rest are not
- Extensions are read from the default branch at the time the work starts. Changes on the work branch do not affect that run
- Parts that cannot be read are dropped, and the reason is kept in the run's record
- Skills and subagents that are symbolic links or submodules count as parts that cannot be read
- A pull request where the agent changed extension files or test settings is marked for a human review

### Safety

- The agent, `setup`, and `checks` all run directly on the host
- They can read files outside the worktree
- They can reach the network
- There is no isolation yet
- Until there is, start "自動進行" only for test repositories
- The factory hides your `gh` login and git credential settings from the agent only through environment variables
- Without isolation, the agent can undo that
- So the agent can use any credential your user account can reach (the `gh` login, the keychain, SSH keys)
- What it can reach is your whole GitHub account, not only the test repository
- The safety checks needed before using auto run on real repositories (the CI state and a secret scan before the push) are covered by Issue #40

## Development

Check commands and implementation guidelines are in [CLAUDE.md](./CLAUDE.md) (Japanese).
Run every check listed there before finishing a change.
