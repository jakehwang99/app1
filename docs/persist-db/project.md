# Project: app1 (To-do REST API)

Status: architecture draft for orchestrator review (updated for the persistence + clear-all
feature run). Not committed.

## Summary

A local JSON REST API for to-do items, built in TypeScript on Node.js with Fastify.
Storage is behind a `TodoRepository` interface: an in-memory store (fast test default) and,
from this run, a durable SQLite store via the built-in `node:sqlite` module (run default).

Stories:

- APP1-S1: to-do CRUD (foundation). **Merged on main.**
- APP1-S2: search by title substring and/or completed status. Depends on APP1-S1. **Merged on main.**
- APP1-S3: durable persistence behind `TodoRepository` (SQLite via `node:sqlite`). Depends on APP1-S2. **This run.**
- APP1-S4: clear-all entries endpoint `DELETE /todos`. Depends on APP1-S3. **This run.**

## Documents

| File | Content |
|---|---|
| `docs/discovery.md` | Approved discovery (S1/S2): problem, scope, stack (section 6) |
| `docs/discovery-persistence.md` | Approved discovery for this run: persistence + clear-all, with open items D1-D9 |
| `docs/hld.md` | High-level design: S1/S2 (sections 1-12) + persistence/clear-all (sections 13-16) |
| `docs/epics.md` | Epics APP1-E1..E5 with scope and done criteria |
| `docs/stories.md` | Stories APP1-S1..S4 with acceptance criteria and dependency |
| `docs/status.md` | Devflow run status (owned by orchestrator) |

## Story and branch plan

| Story | Branch | PR | Status |
|---|---|---|---|
| APP1-S1 | (merged to main) | (merged) | done |
| APP1-S2 | (merged to main) | (merged) | done |
| APP1-S3 | none | none | designed this run (direct commit) |
| APP1-S4 | none | none | designed this run (direct commit) |

**Commit mode for this run is direct** (no branches/PRs). The coder commits the approved
docs on `main`, then each story's work on `main` in dependency order
(S1 -> S2 -> S3 -> S4). No commits are made by the architect. No code is written in this
run - design/docs only.

## Stack

- Node.js, **`engines` pinned to `>= 24.15.0`** (D1; host currently runs v26.15.1), TypeScript strict.
- Fastify with built-in JSON Schema validation (AJV).
- **Persistence: SQLite via the built-in `node:sqlite` module** (run default), in-memory
  store as the test default (D2/D9). `better-sqlite3` is the documented fallback.
- Vitest, Fastify `inject`.
- npm, ESLint, Prettier.
- No new dependencies: `node:sqlite` is built into Node (no `npm install`, no native build).

## Commands

| Command | Purpose |
|---|---|
| `npm install` | Install deps (no new deps this run; `node:sqlite` is built in) |
| `npm run dev` | Start dev server (SQLite run default; `./data/todos.db`) |
| `npm run build` | Compile TypeScript |
| `npm start` | Run compiled server |
| `npm test` | Run Vitest suite (shared contract suite runs against both repos) |
| `npm run lint` | ESLint and Prettier check |

## Configuration

| Var | Default | Purpose |
|---|---|---|
| `PORT` | 3000 | HTTP port |
| `HOST` | 127.0.0.1 | Bind address |
| `TODO_DB_PATH` | `./data/todos.db` | SQLite database file (created on first run; `data/` created if absent) |

## Persistence design (this run; full detail in HLD 13)

- **Seam:** the existing `TodoRepository` interface (Promise-based) is the storage seam;
  routes and service are unchanged. `buildApp` swaps the default from
  `InMemoryTodoRepository` to `SqliteTodoRepository`.
- **Store:** `node:sqlite` `DatabaseSync`. One `todos` table:
  `id TEXT PRIMARY KEY`, `title TEXT NOT NULL`, `completed INTEGER NOT NULL DEFAULT 0
  CHECK (completed IN (0,1))`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`.
  Creation order is the `rowid` (`ORDER BY rowid ASC`).
- **Search contract (HLD 8) preserved in SQL:** escaped lowercased `LIKE` for `q`
  (`%`/`_`/`\` literal), `completed = ?` AND, `ORDER BY rowid ASC`, empty result `[]`,
  fresh row copies. The shared repository-contract suite is parameterized over both repos.
- **Migration in-memory -> persistence:** the `buildApp` swap plus an idempotent
  `CREATE TABLE IF NOT EXISTS`; no data migration. The in-memory repo and its tests are
  kept as the fast test default and the shared contract suite.

## Clear-all design (this run; full detail in HLD 14)

- **`DELETE /todos` -> `204` no body, always** (idempotent; consistent with
  `DELETE /todos/:id`).
- New `TodoRepository.clearAll(): Promise<void>` (additive) and `TodoService.clearAll()`;
  routes never touch the repository.
- In-memory `clearAll` = `Map.clear()`; SQLite `clearAll` = transactional
  `DELETE FROM todos` (single-process, atomic, no cross-request locking).
- v1 is a one-call, unauthenticated local wipe.

## Key decisions

- Persistence: SQLite via `node:sqlite` (run default); in-memory as test default;
  `better-sqlite3` fallback.
- Search: `q` substring on title, case-insensitive, literal; `completed` as `true`/`false`;
  AND-combined; creation order (preserved in SQL via `rowid`).
- Clear-all: `DELETE /todos` -> `204` always, idempotent, single-process/atomic.
- Validation via Fastify JSON Schema, not Zod.
- Error shape: `{ "error": { "code", "message", "details" } }`.
- No pagination, auth, or extra item fields in v1 (assumed; see open items).
- Commit mode: direct (no branches/PRs) this run.

## Resolved open items (D1-D9)

Mirrored in HLD 16. These are final for this run.

| Item | Decision |
|---|---|
| **D1** Node target | Pin `engines` to **Node >= 24.15.0** (Release Candidate, no warning). `node:sqlite` loads on the host's v26.15.1; on < 24.15.0 it is experimental (warns). Fall back to `better-sqlite3` if a project must run on an older v24 line that will not tolerate the warning. |
| **D2** Primary store | **`node:sqlite`** (no native dep). **`better-sqlite3`** is the documented fallback when a guaranteed-stable binding on the pinned Node version is required. Light Postgres is deferred (D8). |
| **D3** File location / gitignore | Durable file at **`./data/todos.db`** (created on first run; `data/` created if absent), configurable via **`TODO_DB_PATH`**. **`.gitignore` adds `data/`**. Tests use `:memory:`/temp-file, never `./data/`. |
| **D4** Clear-all verb | **`DELETE /todos`** (delete whole collection). `POST /todos/clear` rejected for v1 (recorded as the explicit-action alternative). |
| **D5** Clear-all response | **`204` no body, always** (idempotent, consistent with `DELETE /todos/:id`). `200 { "deleted": n }` recorded as the count-reporting alternative, not built in v1. |
| **D6** Gate the wipe | **One-call, unauthenticated local wipe** in v1 (local, single-tenant, no auth). Guard (`?confirm=true`/token) and soft-delete/undo recorded as follow-ups, not built. |
| **D7** Concurrency | **Single-process, atomic, no cross-request locking** (inherited from the in-memory posture). SQLite clear is one transaction; a racing request may or may not observe the clear. Multi-process is the trigger for a real lock (D8). |
| **D8** Graduate to Postgres | Trigger = **multi-user / multi-process / hosted / real concurrency** (any one). None in scope today; SQLite stays. The `TodoRepository` seam makes the swap localized. |
| **D9** Defaults | **In-memory = test default**, **SQLite = run default**; run the shared contract suite against **both** repos. |

## Open items

- No pagination in v1 (discovery Q5).
- No auth in v1 (discovery Q3).
- Item fields are title and completed only (discovery Q4).
- Deployment target assumed local only (discovery Q7).
- **Non-blocking escape hatches** (from `docs/discovery-persistence.md`): reporting the
  number of deleted rows via `200 { "deleted": n }` (D5 alternative), and a guard
  (`?confirm=true`/token) or soft-delete/undo if the clear-all endpoint is ever exposed
  beyond local use (D6 follow-ups). Neither blocks v1.
