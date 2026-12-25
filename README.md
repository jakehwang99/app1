# app1: To-do REST API

A local JSON REST API for to-do items. Built with Node.js, TypeScript, and Fastify.
Items are stored in memory and are lost when the server restarts.

## Requirements

- Node.js 24 or later
- npm

## Install

```bash
npm install
```

## Run

Development server with reload:

```bash
npm run dev
```

Production build and start:

```bash
npm run build
npm start
```

The server listens on `http://127.0.0.1:3000` by default. Override with environment variables:

| Variable | Default     | Purpose      |
| -------- | ----------- | ------------ |
| `PORT`   | `3000`      | HTTP port    |
| `HOST`   | `127.0.0.1` | Bind address |

## Test and lint

```bash
npm test       # Vitest unit and HTTP tests
npm run lint   # ESLint and Prettier check
```

## API

Base path: `/todos`. Request and response bodies are JSON.

A to-do item:

```json
{
  "id": "5b7f0c1e-7a7e-4d3b-9c1e-2f0a4b9d8e11",
  "title": "buy milk",
  "completed": false,
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-01T00:00:00.000Z"
}
```

| Method | Path         | Success                                                | Errors       |
| ------ | ------------ | ------------------------------------------------------ | ------------ |
| POST   | `/todos`     | `201` created item                                     | `400`        |
| GET    | `/todos`     | `200` array of items (optional `q`/`completed` search) | `400`        |
| GET    | `/todos/:id` | `200` item                                             | `404`        |
| PATCH  | `/todos/:id` | `200` updated item                                     | `400`, `404` |
| DELETE | `/todos`     | `204` no body (clears every item, idempotent)          | -            |
| DELETE | `/todos/:id` | `204` no body                                          | `404`        |

Title rules: a string, trimmed, 1 to 200 characters after trimming. Unknown body fields are rejected. `completed` must be a JSON boolean.

### Examples

Set a base URL first:

```bash
BASE=http://127.0.0.1:3000
```

Create an item:

```bash
curl -i -X POST "$BASE/todos" \
  -H 'Content-Type: application/json' \
  -d '{"title":"buy milk"}'
```

Create an item that is already completed:

```bash
curl -X POST "$BASE/todos" \
  -H 'Content-Type: application/json' \
  -d '{"title":"file taxes","completed":true}'
```

List all items, in creation order:

```bash
curl "$BASE/todos"
```

### Search

`GET /todos` accepts two optional query parameters, combined with AND:

| Param       | Meaning                                                |
| ----------- | ------------------------------------------------------ |
| `q`         | Case-insensitive substring match on `title` (literal). |
| `completed` | Exactly `true` or `false` (case-sensitive).            |

- `q` is trimmed before matching and must be 1 to 200 characters after trimming.
- Matching is a literal substring: `%`, `*`, `_`, `\`, and regex characters have no special meaning.
- No matches returns `200 []` (not 404). Results keep creation order.
- Unknown query parameters are ignored. A repeated `q` or `completed` returns `400`.

Find items whose title contains "milk" (in any case):

```bash
curl "$BASE/todos?q=milk"
```

Open items that mention "milk":

```bash
curl "$BASE/todos?q=milk%20&completed=false"  # %20 is a space
```

Only completed items:

```bash
curl "$BASE/todos?completed=true"
```

An invalid `completed` value (anything other than `true` or `false`) returns `400`:

```bash
curl -i "$BASE/todos?completed=yes"   # 400 VALIDATION_ERROR
```

Get one item (replace `ID` with an `id` from a previous response):

```bash
ID=5b7f0c1e-7a7e-4d3b-9c1e-2f0a4b9d8e11
curl "$BASE/todos/$ID"
```

Update the title and mark it completed:

```bash
curl -X PATCH "$BASE/todos/$ID" \
  -H 'Content-Type: application/json' \
  -d '{"title":"buy oat milk","completed":true}'
```

Mark an item open again (only `completed` is changed):

```bash
curl -X PATCH "$BASE/todos/$ID" \
  -H 'Content-Type: application/json' \
  -d '{"completed":false}'
```

Delete an item:

```bash
curl -i -X DELETE "$BASE/todos/$ID"
```

### Clear all

`DELETE /todos` deletes every to-do item in one call and returns `204 No Content`
with no body, always. It is idempotent: calling it again (or on an already-empty
store) also returns `204`. After a clear, `GET /todos` returns `200 []`.

In v1 this is a one-call, unauthenticated local wipe (no confirm flag, token, or
soft-delete). It is a destructive operation with no undo.

```bash
curl -i -X DELETE "$BASE/todos"
curl "$BASE/todos"   # 200 []
```

### Errors

Every error response uses the same shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "title must not be empty",
    "details": [{ "field": "title", "message": "must not be empty or whitespace only" }]
  }
}
```

| HTTP | `code`             | When                                                            |
| ---- | ------------------ | --------------------------------------------------------------- |
| 400  | `VALIDATION_ERROR` | Bad body, invalid JSON, unknown field, empty PATCH, bad title   |
| 404  | `NOT_FOUND`        | Unknown item id, malformed id, or unknown route                 |
| 500  | `INTERNAL_ERROR`   | Unexpected failure. The message is generic; details are logged. |

Example 404 for an unknown item:

```bash
curl -i "$BASE/todos/does-not-exist"
```

## Project layout

```
src/
  server.ts              entry point (PORT, HOST)
  app.ts                 buildApp(): Fastify instance, error handling, routes
  errors.ts              AppError and error codes
  http-errors.ts         maps errors to the standard error body
  todos/
    types.ts             Todo and input types
    schemas.ts           JSON Schemas for bodies and params
    repository.ts        TodoRepository interface
    in-memory-repository.ts
    service.ts           title rules, timestamps, not-found handling
    routes.ts            HTTP routes
test/
  unit/                  service and repository tests
  http/                  endpoint tests (Fastify inject)
```

Routes call the service, and the service calls the repository. Only the repository knows how items are stored.

## Limitations

- In-memory storage only. Data is not persisted across restarts.
- No pagination and no authentication.
- Search is a literal, case-insensitive substring match on `title` only; no fuzzy or full-text search, and no sorting or pagination.
