# High-Level Design: To-do REST API (app1)

Status: draft for orchestrator review. Not committed.
Source: `docs/discovery.md` (approved). Stack per discovery section 6.

## 1. Goals and non-goals

Goals:
- JSON REST API to create, list, get, update, and delete to-do items (Story APP1-S1).
- Search over to-do items by title substring and/or completed status (Story APP1-S2, depends on APP1-S1).
- Consistent JSON error responses and input validation.
- Storage behind a repository interface; in-memory implementation for now.

Non-goals (from discovery section 3): persistence across restarts, auth, multi-user, UI, realtime, deployment beyond local, non-JSON formats.

## 2. Stack

| Concern | Choice |
|---|---|
| Runtime | Node.js v24, TypeScript (strict) |
| HTTP | Fastify |
| Validation | Fastify built-in JSON Schema (AJV). Zod is not used. |
| Persistence | In-memory repository (`Map` plus insertion-order array) behind `TodoRepository` interface |
| IDs | `crypto.randomUUID()` |
| Tests | Vitest for unit tests; Fastify `inject` for HTTP-level tests |
| Tooling | npm, ESLint, Prettier; scripts `dev`, `build`, `start`, `test`, `lint` |

## 3. Components

```
src/
  server.ts              # entry: reads PORT (default 3000) and HOST (default 127.0.0.1), starts app
  app.ts                 # buildApp(deps): creates Fastify instance, registers routes and error handler
  errors.ts              # AppError class and error codes
  todos/
    types.ts             # Todo, CreateTodoInput, UpdateTodoInput, TodoFilter
    schemas.ts           # JSON Schemas for body and query validation
    repository.ts        # TodoRepository interface
    in-memory-repository.ts  # implementation
    service.ts           # business rules (trim/validate title, timestamps, not-found handling)
    routes.ts            # HTTP routes, maps request to service calls
test/
  unit/                  # service and repository tests (Vitest)
  http/                  # endpoint tests via Fastify inject
```

Layering: routes -> service -> repository. Routes never touch the repository directly. The repository is the only place that knows about storage.

## 4. Data model

```ts
type Todo = {
  id: string;          // UUID v4, server-generated
  title: string;       // trimmed, 1..200 chars
  completed: boolean;  // default false
  createdAt: string;   // ISO 8601 UTC, set on create
  updatedAt: string;   // ISO 8601 UTC, set on create and every update
};
```

No other fields in v1 (discovery open question 4 is unresolved; assumed none). Due dates, tags, and priorities are out of scope.

## 5. Repository interface

```ts
interface TodoRepository {
  list(filter?: TodoFilter): Promise<Todo[]>;   // insertion (creation) order
  findById(id: string): Promise<Todo | undefined>;
  create(todo: Todo): Promise<Todo>;
  update(id: string, patch: Partial<Pick<Todo, 'title' | 'completed' | 'updatedAt'>>): Promise<Todo | undefined>;
  delete(id: string): Promise<boolean>;
}

type TodoFilter = {
  q?: string;          // already normalized by service: trimmed, non-empty
  completed?: boolean;
};
```

The in-memory implementation applies `TodoFilter` when listing. A future durable store applies the same filter semantics in its query, so the matching rules in section 8 are the contract, not the implementation.

## 6. API surface

Base path: `/todos`. Content type: `application/json` for request and response bodies.

| Method | Path | Purpose | Success | Errors |
|---|---|---|---|---|
| POST | /todos | Create item | 201 + Todo | 400 |
| GET | /todos | List items; optional search params (section 8) | 200 + Todo[] | 400 |
| GET | /todos/:id | Get one item | 200 + Todo | 404 |
| PATCH | /todos/:id | Partial update | 200 + Todo | 400, 404 |
| DELETE | /todos/:id | Delete item | 204 (no body) | 404 |

Request bodies:
- POST: `{ "title": string, "completed"?: boolean }`. `title` required.
- PATCH: `{ "title"?: string, "completed"?: boolean }`. At least one field required. Unknown fields rejected (`additionalProperties: false`).

Ordering of GET /todos results: creation order (oldest first), stable.

Pagination: none in v1. Discovery open question 5 is unresolved; an unpaginated list is assumed acceptable. Flagged for orchestrator confirmation.

## 7. Error format

All errors use one shape:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "title must be a non-empty string", "details": [] } }
```

| HTTP | code | When |
|---|---|---|
| 400 | VALIDATION_ERROR | Schema failure, invalid JSON, empty PATCH, bad query value |
| 404 | NOT_FOUND | Unknown item ID, or unknown route. Malformed IDs also return 404 (no separate ID-format check). |
| 500 | INTERNAL_ERROR | Unhandled error. Message generic; details logged server-side only. |

`details` is an optional array of `{ field, message }` for validation errors; may be empty.

## 8. Search contract (Story APP1-S2)

Query parameters on `GET /todos`. Both optional; combined with AND.

| Param | Type | Rule |
|---|---|---|
| `q` | string | Title substring search. Leading and trailing whitespace trimmed before matching. After trimming must be 1 to 200 chars, else 400. |
| `completed` | string | Exactly `true` or `false` (lowercase, case-sensitive). Any other value is 400. |

Matching rules for `q`:
- Case-insensitive substring match against `title`.
- Case folding uses `toLowerCase()` on both the query and the title (Unicode-aware, no locale).
- Literal match only: `%`, `*`, `_`, `\`, regex characters have no special meaning.
- Interior whitespace is significant (`"buy milk"` matches only titles containing that exact sequence after lowercasing).
- No tokenization, stemming, or fuzzy matching.

Other rules:
- Omitted `q` or `completed` means no constraint on that field. No params returns all items (same as Story 1 list).
- Repeated parameter (e.g. `q=a&q=b`) is 400 VALIDATION_ERROR.
- Unknown query parameters are ignored.
- Empty result is `200 []`, not 404.
- Result order is creation order, same as unfiltered list.

Examples:
- `GET /todos?q=milk` returns items whose title contains "milk" or "Milk".
- `GET /todos?completed=false` returns open items.
- `GET /todos?q=milk&completed=true` returns completed items containing "milk".
- `GET /todos?completed=yes` returns 400.

## 9. Validation rules

- `title`: string, trimmed, length 1 to 200 characters after trimming. Whitespace-only is rejected.
- `completed`: boolean. Strings such as `"true"` in JSON bodies are rejected (no coercion in bodies; query params are parsed explicitly per section 8).
- Unknown body fields are rejected.

## 10. Non-functional

- Local only: default `127.0.0.1:3000`, configurable with `PORT` and `HOST`.
- Single process. No locking needed beyond JS single-thread semantics for the in-memory store.
- Memory growth unbounded in v1; acceptable for local use. Noted as a limitation.
- Logging: Fastify default logger (pino), no request body logging.
- No secrets, no auth. Server does not persist anything to disk.

## 11. Testing strategy

- Unit: service rules (title trimming and limits, PATCH with no fields, timestamps) and in-memory repository (CRUD, filter semantics for `q` and `completed`, ordering).
- HTTP: `inject` tests for every endpoint's success and error paths, plus every row of the search contract in section 8.
- Shared repository contract test suite so a future durable store can run the same tests.
- Test coverage gate: not set in v1. Each story's acceptance criteria are the done bar.

## 12. Risks and open items

- Pagination and auth not decided (discovery open questions 3 and 5). Assumed none for v1.
- Deployment and durable storage deferred. The repository interface is the seam.
- Search is linear over in-memory items; fine at local scale.
- Stack approval: discovery section 6 is noted as approved for this run.
