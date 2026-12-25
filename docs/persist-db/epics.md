# Epics: To-do REST API (app1)

Status: draft for orchestrator review.
References: `docs/hld.md`, `docs/discovery.md`, `docs/discovery-persistence.md`.

Epics APP1-E1, APP1-E2, APP1-E3 are the original S1/S2 epics (already merged on main).
Epics APP1-E4 and APP1-E5 are added for this feature run (persistence + clear-all).

| Epic ID | Title | Belongs to story | Depends on |
|---|---|---|---|
| APP1-E1 | Project foundation: scaffold, config, error format, validation plumbing | APP1-S1 | none |
| APP1-E2 | To-do CRUD: model, repository, endpoints | APP1-S1 | APP1-E1 |
| APP1-E3 | Search: `q` and `completed` query params, matching rules | APP1-S2 | APP1-E2 |
| APP1-E4 | Persistence: durable store behind `TodoRepository` (SQLite via `node:sqlite`) | APP1-S3 | APP1-E3 |
| APP1-E5 | Clear-all endpoint: `DELETE /todos` | APP1-S4 | APP1-S3 |

## APP1-E1 Project foundation

Goal: runnable TypeScript Fastify app with the cross-cutting pieces every endpoint needs.

Scope:
- npm project, TypeScript strict, ESLint, Prettier, Vitest.
- Scripts: `dev`, `build`, `start`, `test`, `lint`.
- `buildApp()` factory so tests use `inject` without a listening port.
- `server.ts` entry reading `PORT` and `HOST`.
- Error handler mapping to the shape in HLD section 7, including invalid JSON and unknown routes.
- Validation plumbing: schemas registered in Fastify, errors mapped to `VALIDATION_ERROR` with `details`.

Out of scope: any todo routes.

Done when: `npm run dev` starts, `GET /unknown` returns the 404 NOT_FOUND shape, and `npm test` runs (even with a placeholder test).

## APP1-E2 To-do CRUD

Goal: Story 1 functionality. Create, list, get, update, delete in-memory to-do items.

Scope:
- `Todo` type and `TodoRepository` interface (HLD sections 4 and 5).
- In-memory repository implementation.
- Service layer: title trim and length rules, timestamps, not-found handling.
- Routes: POST, GET list (no filters yet), GET by id, PATCH, DELETE (HLD section 6).
- Unit and HTTP tests for each endpoint, success and error paths.

Out of scope: search params (APP1-E3), durable storage.

Done when: all five endpoints behave per HLD section 6 and 7, and tests pass.

## APP1-E3 Search

Goal: Story 2 functionality. Filter `GET /todos` by title substring and/or completed status.

Scope:
- Query schema for `q` and `completed` (HLD section 8).
- `TodoFilter` wiring from route to service to repository `list(filter)`.
- Matching: case-insensitive, literal substring, trimmed query (HLD section 8).
- Tests for every rule in section 8: each param alone, both combined, empty result, invalid values, repeated params, unknown params ignored, creation order preserved.

Depends on APP1-E2 because `GET /todos` and the Todo model must exist first.

Done when: all section 8 examples return the documented results and tests pass.

## APP1-E4 Persistence: durable store behind `TodoRepository`

Goal: Story 3 functionality. A durable `TodoRepository` implementation that survives
restart, behind the existing seam, with no change to routes or service.

Scope:
- `clearAll(): Promise<void>` added to the `TodoRepository` interface (additive; HLD 14.3).
- A `SqliteTodoRepository` implementing all five existing methods plus `clearAll`, using
  the built-in `node:sqlite` `DatabaseSync` (HLD 13.2). Fallback: `better-sqlite3` (HLD
  13.2 / D2).
- DDL: one `todos` table mapping the `Todo` type, with `id` PRIMARY KEY and a `rowid`/
  creation-order key (HLD 13.4). Idempotent `CREATE TABLE IF NOT EXISTS` on open.
- Duplicate `id` translated to the existing `duplicate todo id <id>` rejection (HLD 13.4).
- Filter/order semantics reproduced in SQL: escaped lowercased `LIKE` for `q`
  (case-insensitive, literal; HLD 13.6), `completed = ?` AND, `ORDER BY rowid ASC` for
  creation order.
- `buildApp` default swap: SQLite (run default) via `TODO_DB_PATH` defaulting to
  `./data/todos.db` (HLD 13.5). In-memory repo kept as the **test default** (HLD 15 / D9).
- `.gitignore` adds `data/`; `package.json` `engines` pins `node >= 24.15.0` (HLD 13.3 /
  D1, D3).
- Shared repository-contract suite parameterized over **both** repos: in-memory and
  SQLite, including creation order, literal/case-insensitive filter, "returns copies",
  duplicate-id rejection, and `clearAll` (HLD 15).

Out of scope: clear-all endpoint wiring (APP1-E5), Postgres, auth, multi-process.

Depends on APP1-E3 (the `TodoRepository` seam, the `Todo` model, and the search contract
must exist first).

Done when: the SQLite store passes the shared contract suite, survives a restart in the
run default, and all S1/S2 ACs still pass unchanged.

## APP1-E5 Clear-all endpoint: `DELETE /todos`

Goal: Story 4 functionality. A REST endpoint that wipes all to-do entries.

Scope:
- `DELETE /todos` -> `204` no body, always (idempotent; HLD 14.1 / 14.2 / D4 / D5).
- `TodoService.clearAll()` delegating to `repo.clearAll()`; routes never touch the repo
  (HLD 14.3).
- In-memory `clearAll` = `Map.clear()`; SQLite `clearAll` = transactional
  `DELETE FROM todos` (HLD 14.4 / D7).
- Single-process, atomic, no cross-request locking (HLD 14.4 / D7).
- v1 is a one-call, unauthenticated local wipe (HLD 14.5 / D6).
- HTTP tests via `inject`: 204 + empty body; `GET /todos` then returns `200 []`; a second
  `DELETE /todos` is still 204; empty-store case is 204 (not 404/500).
- Standard error shape on any failure path (HLD 7).

Out of scope: count reporting (`200 { "deleted": n }`), gating/soft-delete, multi-process
locking (HLD 14.2 / 14.5 / 14.6).

Depends on APP1-S3 (the `clearAll` repository method exists before the endpoint can call
it).

Done when: `DELETE /todos` behaves per HLD 14.1-14.5 and the clear-all HTTP and contract
tests pass.
