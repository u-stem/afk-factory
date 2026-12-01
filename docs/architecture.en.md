# Architecture rules

[日本語](./architecture.md) | English

This document is the canonical source for the structure and dependency rules.

The "Rules enforced by tools" are enforced mechanically by `.dependency-cruiser.cjs`, `.oxlintrc.json`, `knip.json`, and `src/architecture.medium.test.ts`.
If this document and the implementation disagree, fix the implementation.

## Overview

- The server lives in `src/server/` and the frontend in `src/client/`
- The server is split into the four Clean Architecture layers
- The frontend is organized by feature (the same shape as bulletproof-react)

## Rules enforced by tools

### Server dependencies

Dependencies may only point inward.

| Location                 | Contents                | May import                                                     | External packages |
| ------------------------ | ----------------------- | -------------------------------------------------------------- | ----------------- |
| `server/domain/`         | Entities, value objects | `server/domain`                                                | Forbidden         |
| `server/application/`    | Use cases, ports        | `server/application`, `server/domain`                          | Forbidden         |
| `server/infrastructure/` | Port implementations    | `server/infrastructure`, `server/application`, `server/domain` | Allowed           |
| `server/presentation/`   | HTTP entry points       | `server/presentation`, `server/application`, `server/domain`   | Allowed           |
| `server/main.ts`         | Composition root        | The four server layers, `client/index.html`                    | Allowed           |

### Globals forbidden on the server

In `server/domain` and `server/application`, I/O that does not go through an import is forbidden too.

| Forbidden globals                                             | Instead                                                  |
| ------------------------------------------------------------- | -------------------------------------------------------- |
| `Bun`, `fetch`, `process`, `crypto`, `performance`, `console` | Do I/O through ports and take values as arguments        |
| `Date`                                                        | Take the time as an argument or through the `Clock` port |
| `setTimeout`, `setInterval`                                   | Schedule work through ports                              |
| `globalThis`, `self`, `window`                                | Do not use                                               |
| `require`                                                     | Use `import`                                             |

- Using `Date` as a type is not forbidden

### Frontend dependencies

| Location                                                                    | Contents                                                   | May import                                          |
| --------------------------------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------- |
| `client/components/`, `client/hooks/`, `client/lib/`                        | Components, hooks, functions used across features (shared) | Shared, external packages                           |
| `client/features/<name>/{api,components,hooks}/`                            | One feature's API calls, components, and hooks             | The same feature, shared, external packages         |
| `client/app/`                                                               | `App.tsx`, providers, routing                              | `client/app`, features, shared, external packages   |
| `client/main.tsx`                                                           | Entry point. Only renders                                  | `client/app`, `client/index.css`, external packages |
| `client/index.html`, `client/index.css`, `client/styles/`, `client/assets/` | HTML, CSS, and files they reference, such as images        | —                                                   |

- Dependencies flow one way only: shared → features → app
- A feature never imports another feature
- Inside a feature, every file goes in `api/`, `components/`, or `hooks/`

### Server–frontend boundary

- Only `client/features/<name>/api/` may reference types from `server/presentation`, using `import type`
- All other imports from client to server are forbidden
- The only import from server to client is `server/main.ts` loading `client/index.html`

### External packages

- External packages are the `dependencies` in `package.json` plus Bun and Node built-ins (`bun`, `bun:*`, `node:*`)
- Production code uses neither `devDependencies` nor imports that cannot be resolved

### File locations

- Every file under `src/` sits in a location from the tables above
- A file in an unlisted location is reported by dependency-cruiser if something imports it, or by knip if nothing uses it

### Imports and tests

- Do not write paths that start with `../`. Import files in parent or other directories through `@/`
- Production code does not import test files (`*.test.*`)
- Test files themselves are exempt from the dependency-direction and global rules
- Files that a test imports are still subject to the location rules

### Rules that close loopholes

- dependency-cruiser has no way to turn rules off from inside the code
- Do not turn off the oxlint rules above with disable comments
- Lint settings live only in `.oxlintrc.json` at the repository root. Do not add nested configs or `.eslintignore`

## Design guidance

Not enforced by tools. Kept through review and convention.

### Server

- One use case per file
- Ports live in `application/ports/`. Examples: `JobRepository`, `Clock`
- The application layer defines ports in the shape its use cases need. Infrastructure follows them
- Infrastructure holds implementations that use `bun:sqlite`, the agent SDK, `Bun.spawn`, and so on
- Presentation validates input with `zod`, calls a use case, and converts the result into a response
- Presentation receives use cases from `main.ts`
- The inner layers do not load modules or read environment variables through `import.meta` (`import.meta.require`, `import.meta.env`, and so on)

### Database

- Table definitions live in `server/infrastructure/db/schema.ts`
  - drizzle-kit reads this file, so it does not import through `@/`
- Migrations live in `server/infrastructure/db/migrations/`
- The function that opens the database (`openDatabase`) and the one that decides where it lives (`resolveDatabasePath`) live in `server/infrastructure/db/`
  - Both `main.ts` and the tests use `openDatabase`
- The functions that decide whether the development database may be recreated (`resetRefusal`, `resetRefusalOnDisk`) also live in `server/infrastructure/db/`
  - Both `tools/db/reset.ts` and `main.ts` use them
  - This is because `main.ts` cannot import from `tools/`
- The database design (tables, constraints, and how migrations are run) is in `docs/database.en.md`
- Only the server process writes to the database
  - Future agents do not open the database directly either. They go through the API or the use cases

### Frontend

- API types are shared through Hono RPC
- The RPC type is `AppType` in `server/presentation/api.ts`
- Functions that make decisions go in the feature's `hooks/` as plain `.ts` files that do not depend on React
  - Small tests cover them fully
- The client does not validate responses with `zod`, because they come from our own server
- shadcn/ui components go in `client/components/ui/`, and `cn` goes in `client/lib/utils.ts`
- Screens load their data in TanStack Router loaders
- While data reloads, the previous screen stays until the reload finishes
  - The router's `defaultStaleReloadMode` is `blocking`
  - This prevents a flicker where a stale list appears first and rows show up later
- Dialogs that open from any screen live in `client/app/app-shell.tsx`
  - Their open state is a single module-level store in the feature's `hooks/`
  - Shared components (such as the command palette) open them through a function that the app passes in

### Common

- Tests sit next to the file they test
- Values that change on every run, such as `Math.random()`, are passed into the inner layers as arguments
- Do not write disable comments as multi-line block comments. The architecture test reads only the first line

## Enforcement

| Tool                              | What it checks                                                                                                                                  |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| dependency-cruiser                | Dependency directions, imports across features, the boundary, external packages, imports of test files, imports of files in unlisted locations  |
| oxlint                            | Use of globals in the inner server layers, imports that start with `../`                                                                        |
| knip                              | Files nothing uses                                                                                                                              |
| `src/architecture.medium.test.ts` | Disable comments that turn off the oxlint rules, lint config files anywhere other than the repository root, test file sizes, I/O in small tests |

### Architecture test (`src/architecture.medium.test.ts`)

- It checks structure, not feature behavior
- It covers all of `src/`, so it sits directly under `src/`. This is an exception to the guidance that tests sit next to their target
- The test size checks also cover the tests in `tools/`
- It imports no product code, so it does not count toward coverage

## Changing the rules

- Update this document, `.dependency-cruiser.cjs`, `.oxlintrc.json`, `knip.json`, and `src/architecture.medium.test.ts` together in the same PR
- When changing how the checks run, also update `lefthook.yml`, `.github/workflows/ci.yml`, and the check commands in CLAUDE.md
- Any change to a config file must be listed under "見てほしい点" (points to review) in the PR
