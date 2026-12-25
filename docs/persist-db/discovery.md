# Discovery: To-do REST API (app1)

Status: draft for orchestrator review. Revised after user feedback. Not committed.

## 1. Problem

The user wants a REST API for managing to-do items. The request is short: "Build a to-do REST API with two stories, the second depending on the first." The repo was empty apart from `docs/` and `github/workflows/`, so there is no existing code, data, or prior API to build on.

The core problem is to give a client a stable, documented way to create, read, update, and delete to-do items, with a second capability layered on top of that foundation: searching those items by title text and/or completed status.

## 2. Users

- **Primary:** the developer or user who will call the API directly (curl, a script, or a frontend the user builds later).
- **Secondary:** a future frontend or other service that consumes the API. No UI is in scope.

Assumed single-tenant for now. No multi-user requirements were stated.

## 3. Scope

### In scope
- A REST API serving JSON over HTTP.
- Story 1 (foundation): to-do item CRUD. Create, list, get by ID, update, delete. Each item has at least an ID, a title, a completed flag, and timestamps. Storage is in-memory (see Section 4).
- Story 2 (depends on Story 1): search over to-do items. Filter by title text (substring match) and/or completed status. Exact query parameter names and matching rules are to be fixed in the architecture step.
- Basic input validation and consistent error responses.
- Automated tests for both stories.
- A README or API description sufficient to run the service and call its endpoints.

### Out of scope (until confirmed)
- Persistence across restarts (in-memory only for now; a durable store is a follow-up story).
- Authentication and multi-user accounts.
- A web or mobile UI.
- Real-time features (websockets, push).
- Deployment infrastructure beyond running locally.
- Non-JSON formats.

### Dependency
Story 2 depends on Story 1. Story 1 must land (data model and CRUD endpoints in place) before Story 2 can be started, since search operates on the items and fields Story 1 creates. This ordering should be reflected in the branch and PR plan.

## 4. Constraints

- **Repo:** `/Users/aperture/projects/app1`, currently empty except `docs/`, `github/workflows/`, and `.gitignore`.
- **Process:** this discovery file is written to `docs/discovery.md` and is not committed. Story IDs, branches, and PRs do not exist yet.
- **Stack:** no stack is set. The recommendation below is a proposal and needs approval.
- **Persistence:** in-memory for now, per user feedback. Data does not survive a server restart. Durable persistence is an out-of-scope follow-up.
- **Environment:** development on macOS (arm64), Node v24 available on the host.

## 5. Open questions

1. **Story 2 definition.** Resolved: Story 2 is search over to-do items by title text and/or completed status. It depends on Story 1.
2. **Persistence.** Resolved: in-memory only for now. Durable storage (local file, SQLite, or Postgres) is an out-of-scope follow-up.
3. **Authentication.** Is the API open, single-user with a token, or multi-user with accounts? Assumed none for now.
4. **Item fields.** Beyond title and completed, are due dates, descriptions, priorities, or tags needed?
5. **Pagination and sorting.** Is list pagination needed from the start, or is an unpaginated list acceptable?
6. **Language and framework.** Any preference? If none, the recommendation below applies.
7. **Deployment target.** Local only, or hosted somewhere? Affects whether a Dockerfile is needed and whether durable persistence will be needed later.
8. **API style.** Plain REST with JSON resources, or a specific convention such as JSON:API or an OpenAPI spec as the source of truth?

## 6. Recommended stack

Proposed, pending approval:

- **Language/runtime:** TypeScript on Node.js (v24 is already present on the host).
- **HTTP framework:** Fastify. It is lightweight, has built-in JSON schema validation, and produces an OpenAPI description with a plugin. Express is a fine alternative if the user prefers it.
- **Persistence:** in-memory store behind a small repository interface, so a durable store can be added later without changing the endpoints. No database dependency.
- **Validation:** the schema validation in Fastify (JSON Schema or Zod, one of the two, not both).
- **Testing:** Vitest for unit tests and an HTTP-level test runner (Fastify's `inject`) for endpoint tests. No browser or e2e tooling needed.
- **Tooling:** npm, ESLint, and Prettier. A single `npm test` and `npm run dev` script.

Rationale: small surface, fast to start, no infrastructure, and strong typing for the API contract. Nothing here requires a paid service.

## 7. Next steps

1. Confirm the remaining open questions (3 through 8) as needed, starting with any that affect the Story 1 data model (4, 5).
2. Approve or change the stack in section 6.
3. Then the pipeline can move to architecture and story breakdown. This discovery makes no design decisions beyond the stack proposal.
