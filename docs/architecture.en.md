# Architecture rules

[日本語](./architecture.md) | English

This document is the canonical source for the structure and dependency rules.

`.dependency-cruiser.cjs`, `.oxlintrc.json`, and `src/architecture.test.ts` enforce these rules mechanically.
If this document and the implementation disagree, fix the implementation.

## Overview

- The server lives in `src/server/` and the frontend in `src/client/`
- The server is split into the four Clean Architecture layers
- The frontend is organized by feature (the same shape as bulletproof-react)

## Server

Dependencies may only point inward.

| Location                 | Contents                | May import                                                     | External packages |
| ------------------------ | ----------------------- | -------------------------------------------------------------- | ----------------- |
| `server/domain/`         | Entities, value objects | `server/domain`                                                | Forbidden         |
| `server/application/`    | Use cases, ports        | `server/application`, `server/domain`                          | Forbidden         |
| `server/infrastructure/` | Port implementations    | `server/infrastructure`, `server/application`, `server/domain` | Allowed           |
| `server/presentation/`   | HTTP entry points       | `server/presentation`, `server/application`, `server/domain`   | Allowed           |
| `server/main.ts`         | Composition root        | The four server layers, `client/index.html`                    | Allowed           |

- External packages include Bun (`bun`, `bun:*`) and `node:*`
- One use case per file
- Ports live in `application/ports/`. Examples: `JobRepository`, `Clock`
- The application layer defines ports in the shape its use cases need. Infrastructure follows them
- Infrastructure holds implementations that use `bun:sqlite`, the agent SDK, `Bun.spawn`, and so on
- Presentation validates input with `zod`, calls a use case, and converts the result into a response
- Presentation never uses infrastructure directly. It receives use cases from `main.ts`

### Forbidden globals

I/O that does not go through an import is also forbidden in `server/domain` and `server/application`.

- Forbidden globals: `Bun`, `fetch`, `process`, `Date`, `globalThis`, `self`, `window`, `require`
- Do I/O from a use case through a port
- Time is passed in as an argument or obtained through a port such as `Clock`
- Using `Date` as a type is not forbidden

## Frontend

| Location                                             | Contents                                                   | May import                                          |
| ---------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------- |
| `client/components/`, `client/hooks/`, `client/lib/` | Components, hooks, functions used across features (shared) | Shared, external packages                           |
| `client/features/<name>/`                            | One feature's API calls, components, and hooks             | The same feature, shared, external packages         |
| `client/app/`                                        | `App.tsx`, providers, routing                              | `client/app`, features, shared, external packages   |
| `client/main.tsx`                                    | Entry point. Only renders                                  | `client/app`, `client/index.css`, external packages |

- Dependencies flow one way only: shared → features → app
- A feature never imports another feature
- Inside a feature, split code into `api/`, `components/`, and `hooks/`
- shadcn/ui components go in `client/components/ui/`, and `cn` goes in `client/lib/utils.ts`
- `index.html` and `index.css` sit directly under `src/client/`

## Server–frontend boundary

- API types are shared through Hono RPC
- Only `client/features/<name>/api/` may reference types from `server/presentation`, using `import type`
- All other imports from client to server are forbidden
- The only import from server to client is `server/main.ts` loading `client/index.html`
- The client does not validate responses with `zod`, because they come from our own server

## Writing imports

- Imports across directories use `@/`. Do not write paths that start with `../`
- Production code does not import test files (`*.test.*`)

## Tests

- Test files (`*.test.ts`, `*.test.tsx`, and so on) are exempt from the dependency rules above
- Tests sit next to the file they test

## Enforcement

| Tool                       | What it checks                                                                                                                                                               |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| dependency-cruiser         | The dependency directions in the tables above, imports across features, the server–frontend boundary, imports of test files, imports of files in locations not in the tables |
| oxlint                     | Use of globals in the inner server layers, imports that start with `../`                                                                                                     |
| knip                       | Files nothing uses (including files in locations not in the tables that nothing imports)                                                                                     |
| `src/architecture.test.ts` | Disable comments that turn off the oxlint rules above, lint config files anywhere other than the repository root                                                             |

- dependency-cruiser has no way to turn rules off from inside the code
- Do not turn off the oxlint rules above with disable comments
- Lint settings live only in `.oxlintrc.json` at the repository root. Do not add nested configs or `.eslintignore`

### Placement test (`src/architecture.test.ts`)

- It checks structure, not feature behavior
- It covers all of `src/`, so it sits directly under `src/`. This is an exception to the rule that tests sit next to their target
- It imports no product code, so it does not count toward coverage

## Changing the rules

- Update this document, `.dependency-cruiser.cjs`, `.oxlintrc.json`, and `src/architecture.test.ts` together in the same PR
- Any change to a config file must be listed under "見てほしい点" (points to review) in the PR

## What cannot be enforced

The tools cannot stop the following. Follow them as conventions.

- Loading through `import.meta.require`
- A multi-line block disable comment that lists another rule first
- Reading values that change on every run, such as `performance.now()`, `crypto.randomUUID()`, and `Math.random()`
