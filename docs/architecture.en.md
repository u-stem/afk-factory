# Architecture rules

[日本語](./architecture.md) | English

This document is the canonical source for the layer structure and dependency rules.

`.oxlintrc.json` and `src/architecture.test.ts` enforce these rules mechanically.
If this document and the implementation disagree, fix the implementation.

## Layers

Dependencies may only point inward.

The server lives in `src/server/` and the frontend in `src/client/`.
Both are split into the same four layers.

| Location                 | Contents                         | May import layers                     | External packages |
| ------------------------ | -------------------------------- | ------------------------------------- | ----------------- |
| `server/domain/`         | Entities, value objects          | None                                  | Forbidden         |
| `server/application/`    | Use cases, ports                 | `server/domain`                       | Forbidden         |
| `server/infrastructure/` | Port implementations             | `server/application`, `server/domain` | Allowed           |
| `server/presentation/`   | HTTP entry points                | `server/application`, `server/domain` | Allowed           |
| `server/main.ts`         | Composition root                 | All                                   | Allowed           |
| `client/domain/`         | Client-side models, pure logic   | None                                  | Forbidden         |
| `client/application/`    | Hooks that use ports, ports      | `client/domain`                       | `react` only      |
| `client/infrastructure/` | Port implementations             | `client/application`, `client/domain` | Allowed           |
| `client/presentation/`   | Components, pages, UI-only hooks | `client/application`, `client/domain` | Allowed           |
| `client/main.tsx`        | Composition root                 | All                                   | Allowed           |

- "None" means a file may import only files in its own layer
- External packages include Bun (`bun`, `bun:*`) and `node:*`
- Exceptions for imports across the server and the frontend are described in "Server–frontend boundary"

### Server

- One use case per file
- Ports live in `application/ports/`. Examples: `JobRepository`, `Clock`
- The application layer defines ports in the shape its use cases need. Infrastructure follows them
- Infrastructure holds implementations that use `bun:sqlite`, the agent SDK, `Bun.spawn`, and so on
- Presentation validates input with `zod`, calls a use case, and converts the result into a response
- Presentation never uses infrastructure directly. It receives use cases from `main.ts`

### Frontend

- The application layer holds hooks that handle data through ports
- Hooks that only concern the look of the screen go in presentation
- Ports live in `application/ports/`. Example: `JobsApi`
- Infrastructure implements ports and calls the server API with `fetch`
- `main.tsx` passes infrastructure implementations to the application layer through React Context, then renders
- shadcn/ui components go in `presentation/components/ui/`, and `cn` goes in `presentation/lib/utils.ts`
- `index.html` and `index.css` sit directly under `src/client/`. `index.css` is imported from `main.tsx`
- If `client/application` needs an external package other than `react`, the operator decides

### Server–frontend boundary

- API types are shared through Hono RPC
- Only `client/infrastructure` may reference types from `server/presentation`, using `import type`
- All other imports from client to server are forbidden
- Imports from server to client are forbidden
- The single exception is the HTML import of `@/client/index.html` in `server/main.ts`
- The client does not validate responses with `zod`, because they come from our own server

## Forbidden globals

I/O that does not go through an import is also forbidden in the inner layers.

| Location                                               | Forbidden globals                                                            |
| ------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `server/domain`, `server/application`, `client/domain` | `Bun`, `fetch`, `process`, `Date`, `globalThis`, `self`, `window`, `require` |
| `client/application`                                   | `fetch`, `globalThis`, `self`, `window`                                      |

- Time is passed in as an argument or obtained through a port such as `Clock`
- Using `Date` as a type is not forbidden

## Writing imports

- Imports across directories use `@/`
- Do not write paths that contain `..`. This applies inside paths that start with `@/` too
- Production code does not import test files (`*.test.*`)

## Tests

- Test files (`*.test.ts`, `*.test.tsx`) are exempt from the layer restrictions
- Tests may also sit next to the entry points (`server/main.test.ts`, `client/main.test.tsx`)

## Enforcement

### oxlint

- The per-layer rules are the `overrides` in `.oxlintrc.json`
- Lint settings live only in `.oxlintrc.json` at the repository root. Do not add nested configs or `.eslintignore`
- Do not turn off layer rules with disable comments

### Placement test (`src/architecture.test.ts`)

- It checks structure, not feature behavior
- It covers all of `src/`, so it sits directly under `src/`. This is an exception to the rule that tests sit next to their target
- It imports no product code, so it does not count toward coverage

It checks that:

- Every source file under `src/` is in a location from the table above
- No disable comment turns off a layer rule
- The only lint config file is `.oxlintrc.json` at the repository root

## Changing the rules

- Update this document, `.oxlintrc.json`, and `src/architecture.test.ts` together in the same PR
- Any change to `.oxlintrc.json` must be listed under "見てほしい点" (points to review) in the PR
- When adding a layer or location, also add it to the placement test's known locations

## What cannot be enforced

Lint and tests cannot stop the following. Follow them as conventions.

- Loading through `import.meta.require`
- A multi-line block disable comment that lists another rule first
- Reading values that change on every run, such as `performance.now()`, `crypto.randomUUID()`, and `Math.random()`
