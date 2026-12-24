# Stories: To-do REST API (app1)

Status: draft for orchestrator review. Not committed. Story IDs assigned here; no branch or PR exists yet.
Reference: `docs/hld.md`, `docs/epics.md`, `docs/discovery.md`.

| Story ID | Title | Epics | Depends on | Branch | PR |
|---|---|---|---|---|---|
| APP1-S1 | To-do item CRUD (Story 1, foundation) | APP1-E1, APP1-E2 | none | none | none |
| APP1-S2 | Search by title substring and/or completed status (Story 2) | APP1-E3 | APP1-S1 | none | none |

Dependency: APP1-S2 cannot start until APP1-S1 has landed (data model, repository, and `GET /todos` list endpoint exist). Branch and PR plan should be sequential: S2 branches from the merged S1 work.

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

Out of scope: search query params (APP1-S2), persistence across restarts, pagination, auth.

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

## Open items for orchestrator

- Pagination: not in v1. Confirm acceptable (discovery Q5).
- Auth: none in v1 (discovery Q3).
- Item fields beyond title and completed: none (discovery Q4).
- No branch or PR created. Coder commits approved docs on a branch later.
