# High-Level Design: To-do REST API (app1)

Status: draft for orchestrator review.
Sources: `docs/discovery.md` (approved, S1/S2) and `docs/discovery-persistence.md`
(approved, this feature run). Stack per discovery section 6.

Sections 1-12 are the original S1/S2 design and are unchanged. Sections 13-16 are
added for this feature run: a durable persistence layer (SQLite via the built-in
`node:sqlite` module) and a "clear all entries" REST endpoint.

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

## 12. Risks and open items (S1/S2; superseded by section 15 for this run)

- Pagination and auth not decided (discovery open questions 3 and 5). Assumed none for v1.
- Deployment and durable storage deferred. The repository interface is the seam.
- Search is linear over in-memory items; fine at local scale.
- Stack approval: discovery section 6 is noted as approved for this run.

---

# 13-16. Feature run: persistence + "clear all entries"

Status: draft for orchestrator review. Source: `docs/discovery-persistence.md`
(approved 2026-12-24). Open items D1-D9 are resolved in section 16 and mirrored in
`docs/project.md`. No application code is written here; the coder implements the
approved design in the next stage (direct commits).

## 13. Persistence design

### 13.1 Goal and seam

Give the app **durable** storage without changing the API. The existing
`TodoRepository` interface (section 5) is the seam: routes and service already only
depend on that interface, and every method is `Promise`-returning "so the interface
matches a future durable store" (code comment in `in-memory-repository.ts`). A durable
implementation is therefore a **drop-in**: swap the default in `buildApp` from
`new InMemoryTodoRepository()` to a SQLite-backed repository and nothing in
`routes.ts`/`service.ts` changes shape.

### 13.2 Primary store: SQLite via the built-in `node:sqlite` module

Decision (D1/D2): use the Node.js built-in **`node:sqlite`** module for the durable
store; **`better-sqlite3`** is the documented fallback. Rationale (from
`discovery-persistence.md` section 4):

- **Zero new dependencies, zero native build.** `node:sqlite` is built into Node - no
  `npm install`, no `node-gyp`/prebuild step, no supply-chain surface. `better-sqlite3`
  is the mature alternative but is a **native module** (prebuilt binaries that can break
  on a Node bump or an unusual platform) - a real ops cost for a "light" local app.
- **Same engine, same performance class.** Both link the same SQLite engine; at local
  to-do volume the difference is within measurement noise.
- **Perfect interface fit.** `TodoRepository` is already `Promise`-based;
  `node:sqlite`'s `DatabaseSync` maps cleanly to the five methods.
- **Durable and trivially testable.** A file (`data/todos.db`, section 13.5) survives
  restart. Tests use an in-memory/temp-file database - **no live server** (section 11
  / `discovery-persistence.md` section 7), preserving the "no network" test property.
- **Atomic "clear all" for free.** `DELETE FROM todos;` inside a transaction is atomic
  (section 14.4).

**Fallback (when to switch to `better-sqlite3`):** if the pinned Node version must
tolerate no experimental warning and a guaranteed-stable API is required on that exact
line, use `better-sqlite3`. The repository code and the HLD section 8 contract are
identical; only the driver import differs, hidden behind a thin `TodoRepository`
wrapper. See D1/D2 in section 16.

### 13.3 Node version target (D1)

The project target is **Node v24** (HLD section 2). The host currently runs **v26.15.1**
(verified: `node:sqlite` loads and exports `Database`, `DatabaseSync`, `Session`,
`Statement`, `StatementSync`, `backup`, `constants`). `node:sqlite` availability by line
(`discovery-persistence.md` section 4.1, cross-checked):

- Node 22.5.0-22.12.x: requires the `--experimental-sqlite` flag.
- Node 22.13.0+ / 24.0.0-24.14.x: available without a flag but **experimental** (prints a
  warning).
- Node **24.15.0+**: **Release Candidate** (Stability 1.2, no warning). Node 25.7.0+,
  26.0.0+: Release Candidate; the Node 27 line is expected to mark it stable.

Decision (D1): **pin the project to Node >= 24.15.0** (Release Candidate, no warning) via
`package.json` `"engines": { "node": ">=24.15.0" }`. This removes the experimental
warning on the target while keeping `node:sqlite` as the primary. Where a project must run
on an older v24 line (< 24.15.0) that will not tolerate the warning, fall back to
`better-sqlite3` (D2). The warning itself is not a blocker for a local app; pinning to
>= 24.15.0 is the clean call and is recorded so the coder sets `engines` and CI matches.

### 13.4 Data model and DDL

One table, `todos`, mapping the `Todo` type (section 4) 1:1, plus a monotonically
increasing integer key that encodes creation order. `node:sqlite` `DatabaseSync` gives
the integer `rowid` for free; the schema makes it explicit and stable.

```sql
CREATE TABLE IF NOT EXISTS todos (
  id         TEXT PRIMARY KEY,                       -- UUID v4, server-generated
  title      TEXT NOT NULL,                          -- trimmed, 1..200 chars
  completed  INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),  -- boolean
  created_at TEXT NOT NULL,                          -- ISO 8601 UTC
  updated_at TEXT NOT NULL                           -- ISO 8601 UTC
);
-- Creation order is the rowid (autoincrement for INTEGER PRIMARY KEY is implied by
-- being the first/only INTEGER key; order by rowid ASC reproduces insertion order).
```

Notes:
- `completed` is stored as `0`/`1` (SQLite has no boolean type) and mapped to JS
  `boolean` on read (`completed: row.completed === 1`). The service still normalizes the
  boolean; the store just persists it.
- `id` is the primary key, so a **duplicate `id` becomes a SQL `UNIQUE`/constraint
  error**. The store translates that to the existing `duplicate todo id <id>` rejection
  so the contract in `in-memory-repository.test.ts` ("rejects duplicate ids") keeps
  passing.
- No index is needed at local scale; add `CREATE INDEX` only if a workload requires it
  (out of scope).
- **Migration of in-memory -> persistence** is purely the swap in `buildApp`
  (section 13.1) plus the DDL above (idempotent `CREATE TABLE IF NOT EXISTS`). There is
  no data migration: the in-memory store is not a source of durable data. The
  `InMemoryTodoRepository` and its tests are **kept** as the fast test default and as the
  shared contract suite (section 15 / D9).

### 13.5 File location and gitignore (D3)

- Durable file at runtime: **`./data/todos.db`** (project-relative, created on first run;
  the `data/` directory is created if absent). Path is configurable via the
  `TODO_DB_PATH` environment variable, defaulting to `./data/todos.db`, mirroring how
  `PORT`/`HOST` are already configurable (`server.ts`).
- **`.gitignore` adds `data/`** so the database file is never committed (a new
  data-at-rest privacy consideration - see `discovery-persistence.md` section 9). The
  current `.gitignore` already ignores `node_modules/`, `dist/`, `coverage/`; `data/` is
  appended.
- Tests never touch `./data/`: they open an in-memory database (`:memory:`) or a
  temp-file database under `os.tmpdir()` deleted per test (section 11), so no test artifact
  lands in the repo.

### 13.6 How the SQL store preserves the HLD section 8 search contract

The service already **normalizes** `q` (trim, 1..200 code points, reject
repeated/array) and `completed` (strict `true`/`false`) before the filter reaches the
repository. The SQL store must **reproduce** the matching and ordering exactly; the
shared repository-contract suite (section 11) is the guard. Concretely, verified against
`node:sqlite` on this host:

- **Case-insensitive literal substring on `title`** (HLD section 8 "literal match only"):
  use a lowercased `LIKE` with **escaped metacharacters** so `%`, `_`, `\` are literal:

  ```sql
  -- q is already normalized (trimmed, non-empty) by the service.
  SELECT ... FROM todos
  WHERE lower(title) LIKE '%' || ? || '%' ESCAPE '\'
  -- ? = percent/underscore/backslash-escaped, lowercased q
  ```

  Verified: `q=%`, `q=_`, `q=*`, `q=\`, `q=.`, `q=(x)` all match only the literal
  character (the existing "regex and LIKE metacharacters are treated literally" test,
  APP1-S2 AC11 / repository "treats regex and LIKE metacharacters literally"). Escaping
  rule: prefix `\` before each `\`, `%`, `_` in the query string before binding.
- **`completed` is an exact boolean AND**: `completed = ?` (bound 0/1). Combined with `q`
  via `AND`. Verified.
- **Creation order (stable)**: `ORDER BY rowid ASC` (equivalently `ORDER BY created_at`
  only if timestamps were monotonic - they are not guaranteed, so `rowid` is the correct,
  collision-free key). Verified: inserting `b,a,c` and selecting `ORDER BY rowid` yields
  `b,a,c`. This keeps "results keep creation order" intact.
- **Returns copies**: SQL row objects are fresh per query, so the "callers cannot mutate
  stored items" invariant holds naturally (no shared references).
- **Empty result is `[]`** (not 404): `SELECT` returns zero rows -> `[]`.

All existing S1/S2 acceptance criteria are preserved; no S1/S2 AC regresses.

## 14. "Clear all entries" REST endpoint design

### 14.1 Verb and path (D4)

Decision (D4): **`DELETE /todos`** (delete the whole collection). Rationale
(`discovery-persistence.md` section 6.1): it is the idiomatic REST way to remove all
items of a collection and reuses the existing resource family (`/todos`,
`/todos/:id`), so it reads as "delete all todos." It is **not** GET (a clear mutates
state; GET must be safe), **not** PATCH (no partial update), and **not** a non-standard
`DELETE /todos/*`.

Alternative considered and rejected for v1: a purpose-named `POST /todos/clear` (explicit
"flush" action, avoids any collection-DELETE ambiguity). It is acceptable but less
idiomatic; `DELETE /todos` is the call unless the user later prefers an explicit action
verb.

### 14.2 Status code and body (D5)

Decision (D5): return **`204 No Content` with no body, always** - consistent with the
existing `DELETE /todos/:id` which already returns 204. Rationale
(`discovery-persistence.md` section 6.2): `DELETE` is idempotent, and a whole-collection
clear has no "not found" case (the collection always exists), so **204 always** is the
clean, client-friendly choice (a retrying client never sees an error for an operation that
already "succeeded").

Alternative considered and rejected for v1: `200` with `{ "deleted": <n> }` (some APIs
report the count). That breaks the no-body 204 convention; it is the escape hatch if the
user later wants the count, recorded as an open item for confirmation.

### 14.3 Interaction with the repository interface

- **Add `clearAll(): Promise<void>` to `TodoRepository`** (additive; existing
  implementations can add it without breaking anything else, per the Promise-based
  contract).
- **Add `TodoService.clearAll()`** that calls `repo.clearAll()`. Routes call the service;
  **routes never touch the repository directly** (layering, section 3).
- Implementations:
  - In-memory: `clearAll()` = `this.items.clear()` (atomic under JS single-thread
    semantics).
  - SQLite: `clearAll()` = a **transactional** `DELETE FROM todos` (section 14.4).
- No schema/`Todo` change. No new request body or query.

### 14.4 Concurrency and atomicity (D7)

Decision (D7): **single-process, atomic, no cross-request locking** in v1 - inherited
from the existing in-memory posture (HLD section 10: "No locking needed beyond JS
single-thread semantics").

- **Atomicity**: the SQLite `clearAll` is one transaction
  (`BEGIN; DELETE FROM todos; COMMIT`), so the store is never half-cleared; there is no
  partial-failure window. The in-memory `Map.clear()` is atomic under single-thread
  semantics.
- **Concurrency with in-flight requests**: a `DELETE /todos` racing a `POST`/`GET` may
  interleave (a request in flight may or may not observe the clear, depending on ordering).
  For a **single-process local** app this is acceptable and documented, not mitigated. If
  the app ever runs multi-process, this is exactly where a real lock/transaction is added
  - part of the "when Postgres is warranted" case (section 14.6 / D8).

### 14.5 Gating the destructive wipe (D6)

Decision (D6): **v1 is a one-call, unauthenticated local wipe.** No confirm flag, token,
or soft-delete. Rationale (`discovery-persistence.md` section 9): the app is local-only,
single-tenant, no auth (HLD section 10), so a destructive one-call `DELETE /todos` is
acceptable for the stated posture.

Documented follow-ups (out of scope for v1, recorded for later): a guard
(`?confirm=true` or a token) if the endpoint is ever exposed, and a soft-delete / undo if
reversibility matters. Neither is built in v1.

### 14.6 Graduation to Postgres (D8)

Decision (D8): **SQLite stays the store until any one of the following becomes true**, at
which point the team graduates to Postgres (the `TodoRepository` seam makes this a
localized swap, per section 4.2 of `discovery-persistence.md`):

- **Multiple concurrent users or multiple processes/instances** of the app.
- **Real cross-process locking / row-level concurrency** with ACID under contention.
- **A hosted/remote deployment** (not local-only).

None of these is in scope today, so SQLite is the right "light" choice now. The trigger is
explicit so the SQLite decision has a clear exit condition.

## 15. Test strategy (persistence + clear-all; no live server)

Keeps the existing model (Vitest + Fastify `inject`, no listening port).

- **Shared repository-contract suite (D9).** The "filter contract (HLD section 8)" suite
  in `test/unit/in-memory-repository.test.ts` is the shared contract. **Run the same suite
  against the new SQLite implementation** by parameterizing it over both repositories, so a
  durable store is proven to match in-memory behavior, including creation order, the
  literal/case-insensitive filter, the "returns copies" invariant, and duplicate-id
  rejection.
- **SQLite in tests (no server).** Open an **in-memory database (`:memory:`)** or a
  **temp-file database** under `os.tmpdir()` deleted in `afterEach`/`afterAll`. No
  Postgres, no Docker, no network. `node:sqlite` runs in the same process as Vitest, so the
  no-network property holds. (The only new caution is the experimental warning on some Node
  lines - see D1; suppress or expect it.)
- **Backward-compat default (D9).** Keep `InMemoryTodoRepository` as the **test default**
  (no server, fast) and SQLite as the **run default** (`buildApp` default, or via
  `TODO_DB_PATH`).
- **Clear-all tests.** Unit (service + repository contract): after `clearAll()`,
  `list()` returns `[]`, `findById(anything)` returns `undefined`, and a subsequent
  `create`/`list` works (store is reusable, not broken); assert idempotency
  (`clearAll()` twice is fine). HTTP (`inject`): `DELETE /todos` returns **204 with empty
  body**; afterwards `GET /todos` returns `200 []`; a second `DELETE /todos` still returns
  204 (idempotent); cover the "empty store" case (204, not 404/500). All via `inject` with
  an injected repo - no server.
- **Regression guard.** The existing S1/S2 AC tests keep passing unchanged; new tests are
  added only for `clearAll` and the new store, plus the shared-contract run.

## 16. Resolved open items (D1-D9)

These decisions are final for this run and mirrored in `docs/project.md`.

| Item | Decision |
|---|---|
| **D1** Node target | Pin `engines` to **Node >= 24.15.0** (Release Candidate, no warning). `node:sqlite` loads on the host's v26.15.1; on < 24.15.0 it is experimental (warns). If a project must run on an older v24 line that will not tolerate the warning, fall back to `better-sqlite3`. |
| **D2** Primary store | **`node:sqlite`** (no native dep). **`better-sqlite3`** is the documented fallback when a guaranteed-stable binding on the pinned Node version is required. Light Postgres is deferred (D8). |
| **D3** File location / gitignore | Durable file at **`./data/todos.db`** (created on first run; `data/` created if absent), configurable via **`TODO_DB_PATH`**. **`.gitignore` adds `data/`**. Tests use `:memory:`/temp-file, never `./data/`. |
| **D4** Clear-all verb | **`DELETE /todos`** (delete whole collection). `POST /todos/clear` rejected for v1 (recorded as the explicit-action alternative). |
| **D5** Clear-all response | **`204` no body, always** (idempotent, consistent with `DELETE /todos/:id`). `200 { "deleted": n }` recorded as the count-reporting alternative, not built in v1. |
| **D6** Gate the wipe | **One-call, unauthenticated local wipe** in v1 (local, single-tenant, no auth). Guard (`?confirm=true`/token) and soft-delete/undo recorded as follow-ups, not built. |
| **D7** Concurrency | **Single-process, atomic, no cross-request locking** (inherited from the in-memory posture). SQLite clear is one transaction; a racing request may or may not observe the clear. Multi-process is the trigger for a real lock (D8). |
| **D8** Graduate to Postgres | Trigger = **multi-user / multi-process / hosted / real concurrency** (any one). None in scope today; SQLite stays. The `TodoRepository` seam makes the swap localized. |
| **D9** Defaults | **In-memory = test default**, **SQLite = run default**; run the shared contract suite against **both** repos. |

### 16.1 Remaining items for the user

None block v1. Two are recorded as future escape hatches the user may confirm later:

- If reporting the number of deleted rows becomes desirable, switch the clear-all
  response to `200 { "deleted": n }` (D5 alternative).
- If the clear-all endpoint is ever exposed beyond local use, add a guard
  (`?confirm=true`/token) or soft-delete/undo (D6 follow-ups).

Both are non-blocking; the v1 design stands without them.
