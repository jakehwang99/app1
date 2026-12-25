# Discovery (new feature run): Persistence layer + "clear all entries" endpoint (app1)

Status: research/draft for the architect/orchestrator. Not committed.
Date: 2026-12-24.
Repo: https://github.com/jakehwang99/app1.git — project path `/Users/aperture/projects/app1`.

This is a **new feature run**. The original two stories (APP1-S1 CRUD, APP1-S2 search) are
already implemented and merged (`origin/feat/app1-s1-todo-crud`, `origin/feat/app1-s2-todo-search`,
both into `main`). This run adds two capabilities on top:

1. A **persistence layer** (durable storage behind the existing `TodoRepository` interface).
2. A **"clear all entries" REST endpoint** (flush/truncate the whole store).

Per the run instructions this file is a fresh discovery. Rather than overwrite the
original S1/S2 `docs/discovery.md`, the persistence discovery is written to this new file
`docs/discovery-persistence.md` and cross-references the original. (Option chosen: **new file**,
noted here.)

---

## 0. What already exists (read first; do not re-solve)

Confirmed from source and git history:

- **Stack (from `docs/hld.md` §2):** Node.js v24 (host default is v26.15.1; the *project target*
  is v24 — see open item D1), TypeScript strict, **Fastify 5.12.x**, AJV built-in JSON-Schema
  validation (no Zod), Vitest 4.x + Fastify `inject`, npm/ESLint/Prettier. `crypto.randomUUID()`
  for IDs.
- **Layering:** `routes -> service -> repository`. Routes never touch the repository. The
  repository is the *only* place that knows about storage (`hld.md` §3). This is the seam we extend.
- **`TodoRepository` interface** (`src/todos/repository.ts`):
  ```ts
  interface TodoRepository {
    list(filter?: TodoFilter): Promise<Todo[]>;        // creation order
    findById(id: string): Promise<Todo | undefined>;
    create(todo: Todo): Promise<Todo>;
    update(id: string, patch: TodoPatch): Promise<Todo | undefined>;
    delete(id: string): Promise<boolean>;
  }
  ```
  All methods are `Promise`-returning *deliberately* "so the interface matches a future durable
  store" (code comment in `in-memory-repository.ts`). A durable implementation can be added
  **without touching routes or service** — this is the key fact that makes persistence a
  localized change.
- **In-memory implementation** (`src/todos/in-memory-repository.ts`): a `Map<string, Todo>` that
  preserves insertion (= creation) order. It applies the `TodoFilter` (`q`, `completed`) in
  `list()`. `create` rejects a duplicate id. All reads return **copies** so callers can't mutate
  stored items.
- **Search contract (HLD §8 / `src/todos/service.ts` `normalizeQuery`):** the service *normalizes*
  `q` (trim, 1..200 code points, reject repeated/array) and `completed` (strict `true`/`false`)
  *before* it reaches the repository; the repository only does the matching
  (`title.toLowerCase().includes(q.toLowerCase())` AND `completed === filter.completed`).
- **Wiring (`src/app.ts` `buildApp`):** accepts `AppOptions.repository`, `now`, `newId`. Tests
  inject a repo, a fake clock, and a deterministic id function, so the whole app is
  **fully mockable without a listening port or a live DB** via `inject`.
- **Tests (S1+S2):** `test/unit/todo-service.test.ts`, `test/unit/in-memory-repository.test.ts`,
  `test/http/todos.test.ts`, `test/http/errors.test.ts`. HTTP tests use `inject` on `buildApp()`.
  The in-memory repo test already includes a "filter contract (HLD section 8)" suite — i.e. a
  **shared repository-contract suite already exists** that a new store should satisfy.

**Consequence:** because the repo is a `Promise` interface and the service normalizes the filter,
a durable store is a drop-in implementation, and a "clear all" operation is a new
`repository.clearAll()` + a new route that delegates to a service method. No existing AC should
regress.

---

## 1. Problem

The app is in-memory only: data is lost on restart and there is no way to wipe the store. The user
wants (a) to **persist to-do entries** and (b) a REST endpoint to **clear all entries**. The user's
first instinct is a "light Postgres setup," but they explicitly asked that **alternatives be
investigated** and a primary option **recommended and justified for a local, lightweight app**, with
a note on when a heavier option (Postgres) is warranted.

Unknowns at the start of this run: the exact durability requirement (must data survive restart?
multi-user?), whether a real server (Postgres/Docker) is acceptable in CI/tests, and the desired
HTTP semantics for "clear all." These are resolved/recommended below and left as decisions for the
architect.

---

## 2. Scope

### In scope
- A durable **persistence implementation** of `TodoRepository`, with a **recommendation** and a
  comparison of light alternatives.
- Migration path **in-memory -> persistence** (how to swap the implementation behind the seam,
  schema/migration, and how the existing in-memory repo and its tests keep working).
- A **"clear all entries" REST endpoint**: verb/semantics, idempotency, concurrency/atomicity,
  interaction with the repository interface, and how to test it.
- Impact on the existing **search behavior** and the **existing test suite**.
- A test strategy that lets tests run **without a live database server**.

### Out of scope (unless the architect decides otherwise)
- Auth / multi-tenant. The store remains single-tenant, single-process, local (`hld.md` §10).
- A web/mobile UI, realtime, non-JSON formats, pagination/sorting (still deferred per `hld.md`).
- Data import/export beyond "clear all," and replication/backups beyond what the chosen store gives
  for free.
- Any code, HLD, epics, or stories (research only, per the run instructions).

---

## 3. Constraints

- **Seam must be respected.** New storage must live behind `TodoRepository`; routes/service stay
  unchanged in shape. (`hld.md` §3.)
- **No regressions.** S1/S2 ACs (incl. all of HLD §8 search rules and the "returns copies"
  invariant) must keep passing.
- **Tests without a live server.** The current suite runs on `buildApp()` + `inject` with no
  network. A persistence choice that forces a real Postgres/Docker in the default test path would
  break this and must be justified.
- **Light / local.** `hld.md` §10: "local only," single process, no infra. "Light" is the stated
  preference; heavier options must earn their keep.
- **Node target.** Project targets **Node v24** (`hld.md` §2). The host runs v26.15.1. Version
  availability of any built-in module must be checked against v24, not just the host (open item D1).
- **Single-thread semantics.** Today the store relies on "JS single-thread semantics" for
  correctness (`hld.md` §10). Any concurrent-access concern in "clear all" is re-examined in §6.
- **Error format.** Any new failure must use the standard `{ error: { code, message, details } }`
  shape (`hld.md` §7).
- **No secrets / no new paid service** without spend approval (workspace red line).

---

## 4. Persistence options (comparison)

The goal is a *drop-in `TodoRepository` implementation* that (a) survives restart, (b) keeps the
HLD §8 filter/order semantics, and (c) lets tests run without a live server. Options below are
rated for a **local, lightweight, single-user** app.

### 4.1 Recommended primary: **SQLite — via `node:sqlite` (built-in), with `better-sqlite3` as the fallback**

**`node:sqlite`** is the Node.js built-in SQLite module. Availability/status (checked 2026-12):
- Node 22.5.0–22.12.x: requires `--experimental-sqlite` flag.
- Node 22.13.0+ / 24.0.0–24.14.x: available without a flag, **experimental** (prints a warning).
- Node **24.15.0+**: **Release Candidate** (Stability 1.2, no warning). Node 25.7.0+ and 26.0.0+:
  also Release Candidate; the Node 27 line is expected to mark it stable.
- **Host reality:** the host runs **Node v26.15.1**, where `node:sqlite` loads fine (verified:
  exports `Database`, `DatabaseSync`, `Session`, `Statement`, `StatementSync`, `backup`,
  `constants`). The **project target is v24**, where `node:sqlite` is present but (on < 24.15.0)
  still prints an "experimental" warning. This is acceptable for a local app; it is **not** a
  blocker. See open item D1.

Why it wins for *this* app:
- **Zero dependencies and zero native-build friction.** It is built into Node — no npm install,
  no `node-gyp`/prebuild step, no supply-chain surface. `better-sqlite3` is the classic alternative
  but is a **native module** (prebuilt binaries; can break on a Node bump or an unusual platform) —
  a real ops cost for a "light" local app. `node:sqlite` removes that cost.
- **Same engine, same performance class.** Both link the same SQLite engine; a well-written
  prepared-statement query runs essentially identically. For a to-do store (low volume) the
  difference is within measurement noise.
- **Perfect interface fit.** `TodoRepository` is already `Promise`-based; `node:sqlite`'s
  `DatabaseSync`/`Database` map cleanly to `create`/`findById`/`update`/`delete`/`list(filter)`.
  Creation order can be enforced by a monotonically increasing `seq`/`rowid` column (see §5),
  preserving the "creation order" contract without a timestamp tie-break.
- **Durable + trivially testable.** A file (e.g. `./data/todos.db`) persists across restart.
  For tests, use an **in-memory or temp-file database** (`:memory:` or a `tmp` file that is deleted
  per test) — **no live server**. This keeps the current "no network" test property.
- **Atomic "clear all" for free.** `DELETE FROM todos;` inside a transaction is atomic and trivial
  (relevant to §6).

When `node:sqlite` is *not* the choice: if the architect requires **guaranteed API stability on a
specific older v24 line** and will not tolerate the experimental warning / minor churn, use
**`better-sqlite3`** instead — it is the mature, well-documented binding with the same semantics, at
the cost of a native dependency. (Either way the repository code and the HLD §8 contract are the
same; only the driver import differs. A thin `TodoRepository` wrapper hides that.)

### 4.2 Light Postgres (the user's first thought)

A local Postgres, e.g. **Postgres in a Docker container** for dev/run, or a lightweight managed
offering, with **`pg-mem`** as an in-memory emulator for tests.

- **Fit with `TodoRepository`:** same as SQLite — a drop-in, `Promise`-based implementation. SQL
  maps to the same five methods; `list(filter)` becomes a parameterized `SELECT ... WHERE`
  (`LOWER(title) LIKE '%' || $1 || '%' ESCAPE ...` plus `completed = $2`), preserving HLD §8
  semantics *if* the LIKE is written to be literal (escape `%`, `_`, `\`) — a subtle portability
  point that SQLite's `INSTR`/`LIKE` also needs care on.
- **Migration in-memory -> Postgres:** identical seam swap; add a connection and a migration
  (one `CREATE TABLE`). More moving parts (DSN, port, lifecycle) than a file.
- **Test strategy:**
  - `pg-mem` (in-memory Postgres emulator) lets unit/repository tests run **without a live
    server**, and it can be bound to `node-postgres` (`pg`) so the same repository code is
    exercised. Caveat: it is an *emulator* — basic index support, all numbers as JS numbers, no
    timezone support, and it does not replicate every Postgres behavior.
  - A real Postgres in a **Docker container** (or a Testcontainers-style fixture) gives the most
    faithful tests but **requires a running container / network** in the default test path — this
    breaks the current "no live server" property and slows/again-couples CI.
- **Ops weight:** **heavy relative to the app.** Postgres is a separate server process: you must
  manage its lifecycle (start/stop), a data directory, and either run it locally or run it in a
  container. For a single-user local to-do store this is real overhead for little benefit.
- **When it is warranted:** if/when the app moves to **multiple concurrent users or multiple
  processes/instances**, needs **row-level concurrency with real locking**, **ACID guarantees under
  contention**, transactional joins across more tables, or a hosted deployment. None of that is in
  scope today.

### 4.3 Other sensible "light" options (briefly)

- **`better-sqlite3`** — see 4.1. The strongest alternative to `node:sqlite`; synchronous,
  synchronous, mature. Downside: native build dependency.
- **JSON file store** — persist the `Map` to a JSON file on each write (or on `close`/interval).
  *Pros:* zero deps, dead simple, easy to read/inspect. *Cons:* **not atomic** (a crash mid-write
  corrupts the file), no concurrency, O(n) rewrite on every write, and "clear all" = rewrite an
  empty file (easy) but crash-safety is poor. Only worth it for a throwaway/demo where
  crash-consistency doesn't matter.
- **`@duckdb/node-api` / DuckDB** — a columnar analytics engine. **Not a fit**: the Node bindings
  are in flux (`duckdb-node` deprecated in favor of `@duckdb/node-api`; support historically lagged
  newer Node lines) and DuckDB is aimed at analytical/batch workloads, not a low-volume OLTP to-do
  store. Reject for this app.
- **Postgres in a container** — see 4.2.
- **In-memory + periodic snapshot to disk** — a hybrid; adds complexity for little gain over SQLite
  for local durability. Reject in favor of SQLite.

### 4.4 Comparison table

| Option | Fits `TodoRepository` | Restart-durable | Tests w/o live server | Native/ops weight | Concurrency for "clear all" | Verdict |
|---|---|---|---|---|---|---|
| **`node:sqlite` (built-in)** | Excellent (Promise seam) | Yes (file) | Yes (`:memory:`/temp file) | None (built-in) | Atomic `DELETE FROM` in a txn | **Primary recommendation** |
| `better-sqlite3` | Excellent | Yes | Yes | Native module (prebuild) | Atomic `DELETE FROM` | Best fallback / if API stability on old v24 required |
| Light Postgres (Docker/local) | Good | Yes | Via `pg-mem` only; real PG needs a server | **Heavy** (separate server) | Real locking / ACID | Warranted only for multi-user/multi-process/hosted |
| JSON file store | OK | Yes (fragile) | Yes | None | Weak (not crash-safe) | Demo only; not crash-safe |
| DuckDB (`@duckdb/node-api`) | Poor fit | Yes | Yes | Native, bindings in flux | N/A | Reject |
| In-memory + snapshot | OK | Partial | Yes | Low | Weak | Reject (SQLite better) |

**Recommendation: implement persistence with SQLite via the built-in `node:sqlite` module**
(file for run, in-memory/temp-file for tests), with `better-sqlite3` as the documented fallback.
Adopt a real Postgres **only when** the app outgrows single-user/single-process local use.

---

## 5. Migration in-memory -> persistence (how, and what it means for the repo)

- **The seam already exists.** `buildApp({ repository })` accepts a `TodoRepository`; swap the
  default from `new InMemoryTodoRepository()` to `new SqliteTodoRepository(dbPath)` and nothing in
  routes/service changes. Tests keep injecting a repo.
- **Creation-order contract.** The in-memory `Map` gives insertion order "for free." A SQL store
  must reproduce it: add an auto-increment `seq`/`rowid` column and `ORDER BY seq` (not by
  `createdAt`, which can collide/tie-break). This keeps HLD §6/§8 "creation order, stable" intact.
- **Filter semantics must be reproduced in SQL.** `q` is case-insensitive **literal** substring
  (HLD §8): use `INSTR`/`LIKE` with `%`/`_`/`\` escaped, or a lowercased `LIKE '%<escaped>%<'`.
  `completed` is an exact boolean AND. The existing repo-contract test suite ("filter contract,
  HLD section 8") should be run against the new store to prove parity.
- **The "returns copies" invariant.** SQL row objects are fresh per query, so the "callers cannot
  mutate stored items" test passes naturally (no shared references).
- **Duplicate-id behavior.** `create` currently *rejects* a duplicate id. With a `PRIMARY KEY
  (id)`, a duplicate becomes a SQL error; the store should translate it to the same
  "duplicate todo id <id>" rejection to keep the contract.
- **`clearAll` (new).** Add `clearAll(): Promise<void>` to the interface (additive; existing
  implementations can add it without breaking anything else) implemented as a transactional
  `DELETE FROM todos` (SQLite) — atomic and O(1)-ish. For the in-memory repo, `clearAll` = clear
  the `Map`. (See §6 for HTTP semantics.)
- **Backward compatibility.** Keep `InMemoryTodoRepository` and its tests (they double as the
  contract suite and as a fast default). Add the SQLite repo as the new durable default; the
  in-memory one remains the test default (no server, fast).

---

## 6. "Clear all entries" REST endpoint design

### 6.1 Verb and path
- **Primary: `DELETE /todos`** (delete the whole collection). This is the idiomatic REST way to
  remove all items of a collection and matches the existing resource family (`/todos`,
  `/todos/:id`). Precedent: `DELETE /artists` to delete all artists; Fastify/other libraries
  support collection `DELETE`.
- It reuses the same resource path as list/create, so it reads as "delete all todos," which is
  unambiguous to the client.
- **Alternative considered:** a purpose-named `POST /todos/clear` (or `POST /todos:clear`) when
  you want an explicit "flush" action and to avoid any collection-DELETE ambiguity. This is
  acceptable but less idiomatic; recommend `DELETE /todos` unless the architect prefers an explicit
  action verb. (Open item D4.)
- **Not GET** (a clear mutates state; GET must be safe), **not PATCH** (no partial update), **not
  `DELETE /todos/*`** (non-standard, client-hostile).

### 6.2 Status code and body
- **Return `204 No Content`, no body** — consistent with the existing `DELETE /todos/:id` which
  returns 204. The store is now empty; there is nothing useful to return.
- **Idempotency:** `DELETE` is idempotent — clearing an already-empty store leaves the same
  (empty) state. **Recommended: always return `204`**, even when the store was already empty, so a
  retrying client never sees an "error" for an operation that already "succeeded." (This is the
  common, client-friendly convention; Microsoft's guidance explicitly says return 204 for DELETE
  even if the thing does not exist. Some guides allow 404 for a not-found delete, but for a
  *whole-collection* clear there is no "not found" — the collection always exists — so **204 always**
  is the clean choice.) Document whichever is chosen and use it everywhere.
- **No body on 204.** If the architect later wants to report how many rows were removed, switch to
  **`200` with a small JSON body** like `{ "deleted": <n> }` (some APIs do this). That is a
  deliberate trade-off (breaks the no-body 204 convention) and is an open item (D5).

### 6.3 Interaction with the repository interface
- Add **`clearAll(): Promise<void>`** to `TodoRepository` (additive; see §5).
- Add a **service method**, e.g. `TodoService.clearAll()`, that calls `repo.clearAll()` and
  returns. Routes call the service; routes never touch the repo directly (keeps layering).
- The in-memory repo implements `clearAll` as `this.items.clear()`; the SQLite repo as a
  transactional `DELETE FROM todos`.

### 6.4 Concurrency / atomicity
- **Atomicity:** implement `clearAll` as a single transaction (`BEGIN; DELETE FROM todos; COMMIT;`)
  in SQLite so the store is never half-cleared. In the in-memory single-thread store, `Map.clear()`
  is atomic under JS single-thread semantics.
- **Concurrency with in-flight requests:** a `DELETE /todos` racing with a `POST /todos` or
  `GET /todos` can interleave. For a **single-process local** app this is acceptable and the HLD
  notes no locking is needed beyond JS single-thread semantics; the new operation inherits the same
  posture. Note this explicitly: **clear-all does not add cross-request locking**, and a request in
  flight may or may not observe the clear depending on ordering. If the app ever runs multi-process,
  this is where you'd add a real lock/transaction (part of the "when Postgres is warranted" case in
  §4.2). For v1: single-process, no extra locking — document it.
- **No partial-failure window** because the clear is one atomic statement.

### 6.5 How it should be tested
- **Unit (service + repository contract):** extend the existing repository-contract suite with a
  `clearAll` case: after `clearAll()`, `list()` returns `[]`, `findById(anything)` returns
  `undefined`, and a subsequent `create`/`list` works (store is reusable, not broken). Assert
  idempotency: `clearAll()` twice is fine.
- **HTTP (`inject`):** `DELETE /todos` returns **204 with empty body**; after it, `GET /todos`
  returns `200 []`; a second `DELETE /todos` still returns 204 (idempotent). Cover the "empty
  store" case too (204, not 404/500).
- **No live server needed:** `buildApp()` + `inject` with an injected in-memory (or temp-file)
  repo, exactly like the existing HTTP tests. No Postgres, no network.
- **Standard error shape** on any failure path (if a clear ever fails, it must map to the
  `{ error: { code, message, details } }` shape — though a transactional `DELETE FROM` rarely
  fails).

---

## 7. Test strategy (without a live database server)

- **Keep the current model:** Vitest + Fastify `inject`, no listening port. This already works and
  must be preserved.
- **Repository contract suite (already exists):** the "filter contract (HLD section 8)" suite in
  `test/unit/in-memory-repository.test.ts` is the shared contract. **Run the same suite against the
  new SQLite implementation** (parameterize the suite over both repos) so a durable store is proven
  to match in-memory behavior, including creation order and the literal/case-insensitive filter.
- **SQLite in tests:** use an **in-memory database (`:memory:`)** or a **temp file deleted per
  test** (e.g. under `os.tmpdir()`, removed in `afterEach`/`afterAll`). No Postgres, no Docker, no
  network. This keeps "tests without a live server" true.
- **For the Postgres path (if ever chosen):** `pg-mem` can back unit/repository tests without a
  server; a real container is optional and, if used, should be an **opt-in** (`TEST_DB_URL` /
  Testcontainers) rather than the default, to preserve the no-server default.
- **Clear-all tests:** as in §6.5, all via `inject` + an injected repo.
- **Regression guard:** the existing S1/S2 AC tests must keep passing unchanged; add new tests only
  for `clearAll` and the new store, plus the shared-contract run.
- **Note on `node:sqlite` in tests:** it runs in the same process as Vitest (no server), so the
  no-network property holds. The only new caution is the experimental-warning on some Node lines
  (suppress or expect it; see D1).

---

## 8. Impact on existing search behavior and existing tests

- **Search (HLD §8) is unchanged as a *contract*.** The repository still receives an already-
  normalized `TodoFilter` and returns matches in creation order. The only work is **re-implementing
  the matching in SQL** for the new store, which must **reproduce** the literal, case-insensitive,
  substring-with-escaped-metacharacters behavior. Risk: SQL `LIKE`/`INSTR` handling of `%`, `_`,
  `\` must be escaped to stay "literal," or `q=%`, `q=_`, `q=.*` tests could break. The existing
  AC11 test ("regex and LIKE metacharacters are treated literally") is the guard.
- **Ordering must be preserved.** Replace "insertion order" with an explicit `seq`/`rowid`
  `ORDER BY` so AC "results keep creation order" still holds.
- **Existing tests should not need edits** to pass, *except* that a durable store must satisfy the
  shared contract suite. No S1/S2 AC should regress.
- **New AC to add later (in stories/epics, not here):** clear-all success (204 + empty store),
  idempotency, and the shared-contract run for the new store.

---

## 9. Security and privacy

- **No new secrets, no paid service** (workspace red line respected). SQLite is local and free;
  Postgres-if-chosen would be local/managed but should not be a paid service without approval.
- **Data-at-rest:** a SQLite file holds to-do data on disk (currently the app stores nothing on
  disk — `hld.md` §10). Decide where the file lives and whether it is git-ignored. **Recommend a
  dedicated `data/` (or a temp path) added to `.gitignore`** so no data is committed. This is a
  new privacy consideration not present today.
- **"Clear all" is destructive and irreversible** at the API level. In v1 it is unauthenticated
  and local-only, which is acceptable per the app's posture, but the architect should confirm:
  should clear-all be gated (a confirm flag, a token, or a `?confirm=true`), or is a one-call wipe
  fine for local use? (Open item D6.) Consider a soft-delete / undo if reversibility matters later.
- **No request-body logging** continues to apply (Fastify default logger). Clear-all logs the
  standard pino line only.

---

## 10. Open items / decisions for the architect

- **D1 — Node version target.** Project docs say Node **v24**; the host runs **v26.15.1**. Confirm
  the target. `node:sqlite` is present on v24 but **experimental (warns) below 24.15.0** and is a
  Release Candidate from 24.15.0. Either pin to **>=24.15.0** or accept the warning, or choose
  `better-sqlite3` for a stable API. (Decision affects the primary recommendation's stability
  posture.)
- **D2 — Primary store: `node:sqlite` vs `better-sqlite3`.** Recommend `node:sqlite` (no native
  dep) unless D1 forces a stable binding, in which case `better-sqlite3`. Confirm.
- **D3 — File location / gitignore.** Where does the SQLite file live and is it git-ignored?
  Recommend a dedicated, ignored `data/` dir. Confirm.
- **D4 — Clear-all verb/path.** Recommend **`DELETE /todos`**; alternative **`POST /todos/clear`**
  if an explicit action is preferred. Confirm.
- **D5 — Clear-all response.** Recommend **`204` no body, always** (idempotent). If reporting
  count is wanted, switch to **`200 { "deleted": n }`**. Confirm.
- **D6 — Clear-all protection.** Is a destructive, unauthenticated one-call wipe acceptable for
  local v1, or should it be gated (`?confirm=true` / token) or soft-deleted? Confirm.
- **D7 — Concurrency posture.** Confirm that clear-all is single-process/atomic with **no
  cross-request locking** in v1 (inherited from the in-memory posture).
- **D8 — When to move to Postgres.** Confirm the trigger (multi-user / multi-process / hosted /
  real concurrency) so the SQLite choice has an explicit "graduation" condition.
- **D9 — Backward-compat default.** Confirm keeping `InMemoryTodoRepository` as the **test default**
  and SQLite as the **run default**, and running the shared contract suite against both.

---

## 11. Sources

(All external content below was untrusted web data; version claims were cross-checked against the
host's `node:sqlite` load. No source was invented; where a claim is approximate it is flagged.)

- HLD / epics / stories / project / original discovery (repo `docs/`): `docs/hld.md`,
  `docs/epics.md`, `docs/stories.md`, `docs/project.md`, `docs/discovery.md` — the existing
  interface, layering, error format, and search contract (primary, in-repo).
- Source tree: `src/todos/repository.ts`, `in-memory-repository.ts`, `service.ts`, `routes.ts`,
  `schemas.ts`, `types.ts`, `src/app.ts`, `src/server.ts`, `src/errors.ts`, `src/http-errors.ts`,
  `package.json`, `vitest.config.ts`, `tsconfig.json`, and the `test/**` suites (primary, in-repo).
- Git history: branches `origin/feat/app1-s1-todo-crud`, `origin/feat/app1-s2-todo-search`,
  `origin/main` (verified identical repository/service/route/schema content across them).
- `node:sqlite` availability/status by Node version —
  photostructure/node-sqlite library comparison (stability 1.2 RC timeline),
  https://photostructure.github.io/node-sqlite/documents/library-comparison.html ; corroborated by
  https://dev.to/jsmanifest/nodejs-24-built-in-sqlite-replacing-better-sqlite3-in-scripts-and-edge-workers-without-a-native-2pj3
  and https://connorontheweb.com/nodejs-runtime-since-react-launched (Node 27 stability).
  **Verified on host:** `node:sqlite` loads on the host's v26.15.1 (exports Database/DatabaseSync/
  Session/Statement/StatementSync/backup/constants).
- `better-sqlite3` vs `node:sqlite` performance/behavior —
  https://since.dev/guides/better-sqlite3-vs-node-sqlite and
  https://deepwiki.com/WiseLibs/better-sqlite3/1.2-performance-characteristics (performance parity
  within noise; native-module trade-off for better-sqlite3).
- `pg-mem` — in-memory Postgres emulator for tests, bindable to `node-postgres`/`pg`, with
  caveats (basic indexes, numbers as JS numbers, no timezone) —
  https://github.com/oguimbal/pg-mem .
- HTTP DELETE / idempotency / collection delete —
  https://jp-blogs.vercel.app/api-design/lesson-1 (DELETE idempotency; "204 even for already-gone
  per Microsoft guidance") and
  https://www.mscharhag.com/api-design/rest-deleting-resources (`DELETE /collection` to delete all;
  optional `200 { "total": n }` body). Corroborating: https://howhttpworks.com/methods/delete.md .
- DuckDB Node bindings status (deprecated `duckdb-node` → `@duckdb/node-api`; support lag) —
  https://www.npmjs.com/package/duckdb and https://github.com/duckdb/duckdb-node (basis for the
  "reject DuckDB" verdict).
- Fastify collection DELETE precedent (delete multiple objects via `fastify.delete`) —
  https://raw.githubusercontent.com/supabase/storage/v1.25.7/src/http/routes/object/deleteObjects.ts
  (illustrative only; not app1 code).

### What could not be found / verified
- No benchmark specific to *this* to-do workload was found; performance claims are "within noise /
  not relevant at local to-do scale," which is the right conclusion here regardless.
- The exact `node:sqlite` behavior on the **project target v24 line** was inferred from the
  published availability table and confirmed to *load* on the host's v26; it was not executed on
  v24 specifically (host has v26). See D1.
- No OpenAPI/JSON:API decision was made (still open from the original discovery, Q8).

---

## 12. Summary and recommendation (top line)

- **Primary persistence: SQLite via the built-in `node:sqlite` module** (file for run; in-memory /
  temp-file for tests), with **`better-sqlite3` as the documented fallback** if a stable binding on
  the pinned Node version is required. **Light Postgres is deferred** — it is the right choice only
  when the app outgrows single-user/single-process local use (D8).
- **Why:** it is a drop-in behind the existing `Promise`-based `TodoRepository` seam, requires no
  native build or new dependency, gives durable storage + atomic "clear all" for free, and keeps
  the existing "tests without a live server" property (SQLite runs in-process).
- **Clear-all endpoint: `DELETE /todos` → `204 No Content`, always (idempotent)**, implemented as a
  new `TodoRepository.clearAll()` (transactional `DELETE FROM` in SQLite / `Map.clear()` in memory)
  called through a new `TodoService.clearAll()`; tested via `inject` with an injected repo, no
  server.
- **No regressions** to S1/S2; the existing shared "filter contract" suite should be run against the
  new store, and SQL filter/order semantics must reproduce HLD §8 (escaped literal `LIKE`,
  `ORDER BY seq`).
- **Top open items:** D1 (pin Node >=24.15.0 or accept the experimental warning / pick
  better-sqlite3), D4 (verb `DELETE /todos` vs `POST /todos/clear`), D5 (204 vs 200-with-count),
  D6 (gate the destructive wipe?).
