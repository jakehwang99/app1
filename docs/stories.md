# Stories: To-do REST API (app1)

Status: draft for orchestrator review. Story IDs assigned here.
References: `docs/hld.md`, `docs/epics.md`, `docs/discovery.md`,
`docs/discovery-persistence.md`.

Stories APP1-S1 and APP1-S2 are the original stories (already merged on main). Stories
APP1-S3 and APP1-S4 are added for this feature run. Commit mode for this run is
**direct** (no PRs): the coder commits approved docs then each story's work on `main`.

| Story ID | Title | Epics | Depends on | Branch | PR |
|---|---|---|---|---|---|
| APP1-S1 | To-do item CRUD (Story 1, foundation) | APP1-E1, APP1-E2 | none | none | none |
| APP1-S2 | Search by title substring and/or completed status (Story 2) | APP1-E3 | APP1-S1 | none | none |
| APP1-S3 | Durable persistence behind `TodoRepository` (Story 3) | APP1-E4 | APP1-S2 | none | none |
| APP1-S4 | Clear-all entries endpoint `DELETE /todos` (Story 4) | APP1-E5 | APP1-S3 | none | none |

Dependency: APP1-S2 cannot start until APP1-S1 has landed (data model, repository, and
`GET /todos` list endpoint exist).

Dependency (this run): **APP1-S3 (persistence) depends on APP1-S2** - it extends the
`TodoRepository` seam and the search contract. **APP1-S4 (clear-all) depends on APP1-S3**
- the `clearAll()` repository method is added in S3, and the endpoint in S4 calls it
through the service. Because both new stories add to the same seam (`TodoRepository`) and
share the contract-suite refactor, they are sequenced S3 -> S4 on `main` to avoid merge
conflicts. (See "Dependency and branch plan" below.)

> **Dependency note (S4 vs S3).** Clear-all is *functionally* independent of the SQLite
> store: `DELETE /todos` can be built on top of the in-memory repo alone (it only needs
> `TodoRepository.clearAll()`, not a durable store). However, `clearAll()` is **added to
> the interface in S3**, so S4 must land after S3 to keep the story set conflict-free and
> the shared contract suite stable. If the user prefers, S4 can be reordered to land right
> after S2 and S3 after S4; the interface addition then moves to whichever story lands
> first. Recorded as a soft preference, not a hard dependency.

---

## APP1-S1: To-do item CRUD

Epics: APP1-E1, APP1-E2. Depends on: none.

User story: As an API user, I want to create, list, read, update, and delete to-do items, so that I can manage my tasks over HTTP.

Acceptance criteria:
1. `POST /todos` with `{ "title": "x" }` returns 201 and the created item with `id`, `title`, `completed: false`, `createdAt`, `updatedAt`.
2. `POST /todos` with `completed: true` in the body creates the item completed.
3. `POST /todos` with missing, empty, whitespace-only, or >200-character title returns 400 VALIDATION_ERROR.
4. `POST /todos` with unknown body fields or invalid JSON returns 400 VALIDATION_ERROR.
5. `GET /todos` returns 200 and all items in creation order; empty store returns `[]`.
6. `GET /todos/:id` returns 200 and the item, or 404 NOT_FOUND for an unknown or malformed ID.
7. `PATCH /todos/:id` with `title` and/or `completed` returns 200 with the updated item; `updatedAt` changes, `createdAt` does not.
8. `PATCH /todos/:id` with empty body or no recognized fields returns 400 VALIDATION_ERROR; unknown ID returns 404.
9. `PATCH` title rules match create (trim, 1 to 200 chars).
10. `DELETE /todos/:id` returns 204 with no body; subsequent GET returns 404; deleting an unknown ID returns 404.
11. Unknown routes return 404 NOT_FOUND in the standard error shape.
12. Error responses always use `{ "error": { "code", "message", "details" } }`.
13. Unit tests cover service and repository; HTTP tests cover every endpoint's success and error paths.
14. README covers how to install, run (`npm run dev`), test, and call each endpoint with curl examples.

Out of scope: search query params (APP1-S2), persistence across restarts, clear-all,
pagination, auth.

### Stories split for the coder (within APP1-S1)
- Tasks by epic: E1 (scaffold, error handler, validation plumbing), then E2 (model, repository, service, routes, tests).
- Suggested commit order on the S1 branch: scaffold, error format, model and repository, service, routes, tests, README.

---

## APP1-S2: Search by title substring and/or completed status

Epics: APP1-E3. Depends on: APP1-S1 (needs `GET /todos`, the Todo model, and the in-memory repository).

User story: As an API user, I want to search to-do items by title text and/or completed status, so that I can find the items I need without listing everything.

Contract (full detail in HLD section 8):
- Query params on `GET /todos`: `q` (title substring) and `completed` (`true` or `false`). Both optional; AND-combined.
- `q`: trimmed; must be 1 to 200 chars after trim, else 400. Case-insensitive literal substring match on `title`. No wildcards, regex, or fuzzy matching.
- `completed`: exactly `true` or `false`, case-sensitive, else 400.
- Repeated params return 400. Unknown params are ignored.
- No matches returns `200 []`. Order is creation order.

Acceptance criteria:
1. `GET /todos?q=milk` returns items whose title contains "milk" in any case, and no others.
2. `GET /todos?completed=true` returns only completed items; `completed=false` returns only open items.
3. `GET /todos?q=milk&completed=false` returns only open items that match "milk" (AND).
4. With no params, `GET /todos` behaves exactly as in APP1-S1 AC5.
5. `q` with surrounding whitespace is trimmed before matching (`q=%20milk%20` matches the same as `q=milk`).
6. `q` that is empty or whitespace-only returns 400 VALIDATION_ERROR.
7. `q` longer than 200 chars after trimming returns 400 VALIDATION_ERROR.
8. `completed` values other than `true` or `false` (including `TRUE`, `1`, `yes`, empty string) return 400 VALIDATION_ERROR.
9. Repeated `q` or `completed` params return 400 VALIDATION_ERROR.
10. Unknown query params are ignored and do not change results.
11. Matching treats `%`, `*`, `_`, `\`, and regex metacharacters as literal characters.
12. Results keep creation order.
13. No matches returns 200 with `[]`, not 404.
14. Tests cover every AC above, plus the repository filter contract (shared suite).
15. README gets a search section with examples.

Out of scope: fuzzy or full-text search, sorting options, pagination, searching fields other than `title`.

### Stories split for the coder (within APP1-S2)
- Tasks by epic: E3 only (query schema, filter wiring, repository filter, tests, README section).

---

## APP1-S3: Durable persistence behind `TodoRepository`

Epics: APP1-E4. Depends on: APP1-S2 (the `TodoRepository` seam, the `Todo` model, and the
HLD section 8 search contract must exist first).

User story: As a user, I want my to-do items to persist across restarts, so that my data
is not lost when the server restarts - without the API changing.

Design (full detail in HLD 13):
- Primary store is the built-in **`node:sqlite`** module; `better-sqlite3` is the
  documented fallback (HLD 13.2 / D2).
- One `todos` table (HLD 13.4) with `id` PRIMARY KEY and creation order via `rowid`.
- File at `./data/todos.db` (configurable via `TODO_DB_PATH`), `.gitignore` adds `data/`
  (HLD 13.5 / D3).
- `TodoRepository` gains `clearAll(): Promise<void>` (additive; HLD 14.3).
- The service normalizes the filter; the SQL store reproduces HLD section 8: escaped
  lowercased `LIKE` for `q`, `completed = ?` AND, `ORDER BY rowid ASC` (HLD 13.6).

Acceptance criteria:
1. `TodoRepository` interface gains `clearAll(): Promise<void>` and `InMemoryTodoRepository`
   implements it (`Map.clear()`), without changing any existing method's behavior.
2. A `SqliteTodoRepository` exists, implements all five existing methods plus `clearAll`,
   and passes the **shared repository-contract suite** (creation order, case-insensitive
   literal `q`, `completed` AND, "returns copies", duplicate-id rejection, empty store is
   `[]`).
3. The SQL store reproduces HLD section 8 exactly: `q=%`, `q=_`, `q=\\`, `q=.*` are
   literal; `q=milk`/`MILK` match case-insensitively; `ORDER BY rowid` keeps creation
   order under filters (the "treats regex and LIKE metacharacters literally" and "keeps
   creation order" cases).
4. A duplicate `id` on `create` rejects with the existing `duplicate todo id <id>` error
   (translated from the SQL constraint).
5. The shared contract suite runs against **both** `InMemoryTodoRepository` and
   `SqliteTodoRepository` and both pass (parameterized; HLD 15 / D9).
6. In tests, the SQLite store uses an in-memory (`:memory:`) or temp-file database; no
   live server, no network, and no test artifact under `./data/` (HLD 15 / D3).
7. `buildApp` defaults to the SQLite store at runtime (run default) via `TODO_DB_PATH`
   defaulting to `./data/todos.db`, creating `data/` if absent; `InMemoryTodoRepository`
   remains the test default (HLD 15 / D9).
8. Data survives a restart: a created item is present after the store is closed and
   reopened on the same file path.
9. `.gitignore` contains `data/`; `package.json` `engines` pins `node >= 24.15.0` (HLD
   13.3 / D1, D3).
10. All APP1-S1 and APP1-S2 acceptance criteria still pass unchanged (no regressions).

Out of scope: clear-all endpoint wiring (APP1-S4), Postgres, auth, multi-process,
pagination.

### Stories split for the coder (within APP1-S3)
- Tasks by epic: E4 only (interface `clearAll`, `SqliteTodoRepository` + DDL,
  `buildApp`/config swap, `.gitignore`, `engines`, parameterized contract suite, restart
  test). One small PR-sized commit.

---

## APP1-S4: Clear-all entries endpoint `DELETE /todos`

Epics: APP1-E5. Depends on: APP1-S3 (the `TodoRepository.clearAll()` method and the
parameterized contract suite must exist first).

User story: As a user, I want to delete every to-do entry in one call, so that I can wipe
the store cleanly.

Design (full detail in HLD 14):
- **`DELETE /todos`** -> **`204` no body, always** (idempotent; HLD 14.1 / 14.2 / D4 / D5).
- `TodoService.clearAll()` delegates to `repo.clearAll()`; routes never touch the repo
  (HLD 14.3).
- In-memory `clearAll` = `Map.clear()`; SQLite `clearAll` = transactional
  `DELETE FROM todos` (HLD 14.4 / D7).
- Single-process, atomic, no cross-request locking (HLD 14.4 / D7).
- v1 is a one-call, unauthenticated local wipe (HLD 14.5 / D6).

Acceptance criteria:
1. `DELETE /todos` returns **204 with no body** when the store has items.
2. After `DELETE /todos`, `GET /todos` returns **200 `[]`** (store is empty).
3. `DELETE /todos` on an **empty** store returns **204** (not 404/500).
4. `DELETE /todos` is **idempotent**: a second call in a row returns **204**.
5. `TodoService.clearAll()` exists and calls `repo.clearAll()`; the route calls the
   service (routes never touch the repository directly; HLD 14.3).
6. The SQLite `clearAll` is **transactional** (one `DELETE FROM todos` in a transaction),
   so the store is never half-cleared (HLD 14.4 / D7).
7. The clear-all operation is **single-process, atomic, with no cross-request locking**;
   a racing request may or may not observe the clear (documented, not mitigated; HLD
   14.4 / D7).
8. Any failure path (if a clear ever fails) uses the standard
   `{ "error": { "code", "message", "details" } }` shape (HLD 7).
9. Clear-all is a **one-call, unauthenticated local wipe** in v1 (no confirm flag, token,
   or soft-delete; HLD 14.5 / D6).
10. HTTP tests via `inject` cover AC1-AC4 plus the empty-store case, with an injected repo
    and no live server (HLD 15).
11. All APP1-S1, APP1-S2, and APP1-S3 acceptance criteria still pass unchanged
    (no regressions).

Out of scope: count reporting (`200 { "deleted": n }`), gating (`?confirm=true`/token),
soft-delete/undo, multi-process locking (HLD 14.2 / 14.5 / 14.6).

### Stories split for the coder (within APP1-S4)
- Tasks by epic: E5 only (`TodoService.clearAll`, `DELETE /todos` route, clear-all HTTP
  tests). One small PR-sized commit.

---

## Dependency and branch plan (this run)

- **Order:** APP1-S1 -> APP1-S2 -> **APP1-S3 -> APP1-S4**. S3 before S4 because S3 adds
  `clearAll()` to the interface and the parameterized contract suite that S4 builds on.
- **Commit mode: direct.** No branches or PRs this run. The coder commits the approved
  docs on `main`, then each story's work on `main` in order.
- **Regressions:** every new story's acceptance criteria include "all prior ACs still pass"
  (S3 AC10, S4 AC11); the shared contract suite guards S1/S2.

---

## Open items for orchestrator

- Pagination: not in v1. Confirm acceptable (discovery Q5).
- Auth: none in v1 (discovery Q3).
- Item fields beyond title and completed: none (discovery Q4).
- Commit mode for this run is **direct** (no branches/PRs); the coder commits approved
  docs and each story's work on `main` in dependency order (S1 -> S2 -> S3 -> S4).
- Future escape hatches (non-blocking, from `docs/discovery-persistence.md`): report the
  number of deleted rows via `200 { "deleted": n }` (D5 alternative); add a guard
  (`?confirm=true`/token) or soft-delete/undo if the clear-all endpoint is ever exposed
  beyond local use (D6 follow-ups).
