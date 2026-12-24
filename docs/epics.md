# Epics: To-do REST API (app1)

Status: draft for orchestrator review. Not committed.
Reference: `docs/hld.md`.

| Epic ID | Title | Belongs to story | Depends on |
|---|---|---|---|
| APP1-E1 | Project foundation: scaffold, config, error format, validation plumbing | APP1-S1 | none |
| APP1-E2 | To-do CRUD: model, repository, endpoints | APP1-S1 | APP1-E1 |
| APP1-E3 | Search: `q` and `completed` query params, matching rules | APP1-S2 | APP1-E2 |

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
