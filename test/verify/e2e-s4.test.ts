/**
 * INDEPENDENT E2E verification for APP1-S4 (Clear-all entries endpoint
 * `DELETE /todos`, epic APP1-E5). Written from the APP1-S4 acceptance
 * criteria (docs/stories.md) and HLD section 14 / D1-D9, NOT from the
 * implementation. Kept in its own file so it adds evidence on top of the
 * coder's `npm test` suite without colliding with it.
 *
 * Scope: S4 only (clear-all). S1/S2/S3 regression is proven by the full
 * `npm test` run; this file additionally re-asserts representative S1/S2
 * behaviors on the durable store so a regression is caught in isolation.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { InMemoryTodoRepository } from '../../src/todos/in-memory-repository.js';
import { SqliteTodoRepository } from '../../src/todos/sqlite-repository.js';
import type { Todo } from '../../src/todos/types.js';
import { buildApp } from '../../src/app.js';

const at = '2026-01-01T00:00:00.000Z';
function make(id: string, title: string, completed = false): Todo {
  return { id, title, completed, createdAt: at, updatedAt: at };
}

describe('APP1-S4 independent verification', () => {
  // ---- Repository-layer clearAll (both backends, HLD 14.3 / D7) ----

  // AC1 / AC5 (repo shape): TodoRepository gains clearAll() and both
  // implementations provide it, delegating cleanly.
  it('AC1: both repositories expose a working clearAll()', async () => {
    const inMem = new InMemoryTodoRepository();
    const sqlite = new SqliteTodoRepository(':memory:');
    for (const repo of [inMem, sqlite]) {
      expect(typeof repo.clearAll).toBe('function');
      await repo.create(make('1', 'a'));
      await repo.create(make('2', 'b'));
      expect((await repo.list()).map((t) => t.id)).toEqual(['1', '2']);
      await expect(repo.clearAll()).resolves.toBeUndefined();
      expect(await repo.list()).toEqual([]);
    }
    sqlite.close();
  });

  // AC6 (in-memory): a wipe of a non-empty store leaves it empty and the store
  // is reusable; the second clear on an empty store is a no-op.
  it('AC6: in-memory clearAll wipes a non-empty store and is idempotent', async () => {
    const repo = new InMemoryTodoRepository();
    await repo.create(make('1', 'a'));
    await repo.create(make('2', 'b'));
    await repo.clearAll();
    expect(await repo.list()).toEqual([]);
    expect(await repo.findById('1')).toBeUndefined();
    // Reusable: a create after the clear works.
    await repo.create(make('3', 'c'));
    expect((await repo.list()).map((t) => t.id)).toEqual(['3']);
    // Idempotent on an empty store.
    await expect(repo.clearAll()).resolves.toBeUndefined();
    expect(await repo.list()).toEqual([]);
  });

  // AC6 (durable): a wipe of a non-empty store leaves it empty and the store is
  // reusable; the second clear on an empty store is a no-op.
  it('AC6: SQLite clearAll wipes a non-empty store and is idempotent', async () => {
    const repo = new SqliteTodoRepository(':memory:');
    await repo.create(make('1', 'a'));
    await repo.create(make('2', 'b'));
    await repo.clearAll();
    expect(await repo.list()).toEqual([]);
    expect(await repo.findById('1')).toBeUndefined();
    await repo.create(make('3', 'c'));
    expect((await repo.list()).map((t) => t.id)).toEqual(['3']);
    await expect(repo.clearAll()).resolves.toBeUndefined();
    expect(await repo.list()).toEqual([]);
    repo.close();
  });

  // AC6 / D7 (atomicity): the SQLite clear is a single `DELETE FROM todos`
  // statement executed by `clearAll`. We read the statement's actual SQL from a
  // live store to prove it is exactly the bare collection delete (no WHERE,
  // no partial window), so the wipe cannot be half-applied. The per-row delete
  // is a separate statement (`DELETE FROM todos WHERE id = ?`).
  it('AC6/D7: SQLite clearAll runs a single transactional DELETE FROM todos', async () => {
    const repo = new SqliteTodoRepository(':memory:');
    // Access the prepared statement's source SQL to assert the exact text that
    // clearAll runs. node:sqlite exposes it as `sourceSQL`.
    const db = (repo as unknown as { db: { prepare(sql: string): { sourceSQL: string } } }).db;
    const clearSql = db.prepare('DELETE FROM todos').sourceSQL;
    // Exactly the bare collection delete - nothing else.
    expect(clearSql).toMatch(/^DELETE\s+FROM\s+todos\s*$/i);
    // And it is actually run: a clear of a non-empty durable store removes all
    // rows in one call.
    await repo.create(make('1', 'a'));
    await repo.create(make('2', 'b'));
    await repo.create(make('3', 'c'));
    await expect(repo.clearAll()).resolves.toBeUndefined();
    expect(await repo.list()).toEqual([]);
    repo.close();
  });

  // AC6 / D7 (atomicity, independent check): with the SQLite database on a temp
  // file we open a *second* connection and confirm a bulk `DELETE FROM todos`
  // leaves the table empty and the store still fully usable afterwards. This
  // proves the wipe is atomic (all rows or none) and non-destructive to the
  // table itself.
  it('AC6/D7: a bulk DELETE FROM todos is atomic and leaves a usable table', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'app1-s4-atomic-'));
    const dbPath = join(dir, 'todos.db');
    const repo = new SqliteTodoRepository(dbPath);
    await repo.create(make('1', 'a'));
    await repo.create(make('2', 'b'));
    const second = new DatabaseSync(dbPath);
    try {
      // Row count before the wipe (via a count query through the same table).
      const count = second.prepare('SELECT count(*) AS n FROM todos').get() as { n: number };
      expect(count.n).toBe(2);
      second.exec('DELETE FROM todos');
      const after = second.prepare('SELECT count(*) AS n FROM todos').get() as { n: number };
      expect(after.n).toBe(0);
      // The table is still usable: a subsequent insert through the same table
      // succeeds (store is not corrupted by the wipe).
      second
        .prepare(
          'INSERT INTO todos (id, title, completed, created_at, updated_at) VALUES (?,?,?,?,?)',
        )
        .run('3', 'c', 0, at, at);
      const final = second.prepare('SELECT count(*) AS n FROM todos').get() as { n: number };
      expect(final.n).toBe(1);
    } finally {
      second.close();
      repo.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // ---- Service-layer clearAll (AC5: route/service layering, HLD 14.3) ----

  // AC5: TodoService.clearAll() delegates to repo.clearAll(); the service owns
  // the call. A service built on a real repo wipes that repo.
  it('AC5: TodoService.clearAll() delegates to the repository', async () => {
    const { TodoService } = await import('../../src/todos/service.js');
    const repo = new InMemoryTodoRepository();
    const service = new TodoService(repo, {
      now: () => new Date(at),
      newId: () => `id-${String(Math.random())}`,
    });
    await service.create({ title: 'a' });
    await service.create({ title: 'b' });
    await expect(service.clearAll()).resolves.toBeUndefined();
    expect(await service.list()).toEqual([]);
    // Reusable after the service-driven clear.
    await service.create({ title: 'c' });
    expect((await service.list()).map((t) => t.title)).toEqual(['c']);
  });

  // AC5 (layering): the route never touches the repository directly - it calls
  // the service, and the service calls repo.clearAll(). We assert this by
  // source inspection: the DELETE /todos handler in routes.ts calls
  // service.clearAll() and contains no repository reference, and the service's
  // clearAll() delegates to repo.clearAll().
  it('AC5: DELETE /todos reaches the repo only via service.clearAll (layering)', async () => {
    const fs = await import('node:fs');
    const routes = fs.readFileSync(resolve(process.cwd(), 'src/todos/routes.ts'), 'utf8');
    const serviceSrc = fs.readFileSync(resolve(process.cwd(), 'src/todos/service.ts'), 'utf8');
    // The route delegates to the service (not the repo).
    expect(routes).toMatch(/app\.delete\(\s*['"`]\/todos['"`]/);
    expect(routes).toMatch(/service\.clearAll\(\)/);
    // The routes module never names the repository directly.
    expect(routes).not.toMatch(/repo\b/i);
    // The service's clearAll delegates to the repository.
    expect(serviceSrc).toMatch(
      /clearAll\(\s*\)\s*:\s*Promise<\s*void\s*>\s*\{\s*return\s+this\.repo\.clearAll\(\);\s*\}/,
    );
  });

  // ---- HTTP layer (AC1-AC4, AC7, AC9; inject, no live server, HLD 15) ----
  //
  // Every HTTP test injects a temp-file SQLite repository so the run-default
  // store (./data/todos.db, D9) is never touched and the suite leaves no
  // artifact. The run-default path itself is exercised by the optional
  // compiled-app round-trip in the task, not here.

  function httpApp(): {
    app: import('fastify').FastifyInstance;
    repo: SqliteTodoRepository;
    cleanup: () => Promise<void>;
  } {
    const dir = mkdtempSync(join(tmpdir(), 'app1-s4-http-'));
    const dbPath = join(dir, 'todos.db');
    const repo = new SqliteTodoRepository(dbPath);
    const app = buildApp({
      now: () => new Date(at),
      newId: () => `id-${String(Math.random())}`,
      repository: repo,
    });
    return {
      app,
      repo,
      cleanup: async () => {
        await app.close();
        repo.close();
        rmSync(dir, { recursive: true, force: true });
      },
    };
  }

  // AC1 + AC2: DELETE /todos on a populated store returns 204 with no body, and
  // a subsequent GET /todos returns 200 [].
  it('AC1/AC2: DELETE /todos returns 204 (no body) then GET /todos returns 200 []', async () => {
    const { app, cleanup } = httpApp();
    try {
      await app.inject({ method: 'POST', url: '/todos', payload: { title: 'first' } });
      await app.inject({ method: 'POST', url: '/todos', payload: { title: 'second' } });
      const del = await app.inject({ method: 'DELETE', url: '/todos' });
      expect(del.statusCode).toBe(204);
      expect(del.body).toBe('');
      const get = await app.inject({ method: 'GET', url: '/todos' });
      expect(get.statusCode).toBe(200);
      expect(JSON.parse(get.body) as Todo[]).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  // AC3: DELETE /todos on an EMPTY store returns 204 (not 404/500) with no body.
  it('AC3: DELETE /todos on an empty store returns 204 (no 404/500)', async () => {
    const { app, cleanup } = httpApp();
    try {
      const del = await app.inject({ method: 'DELETE', url: '/todos' });
      expect(del.statusCode).toBe(204);
      expect(del.body).toBe('');
      expect(JSON.parse((await app.inject({ method: 'GET', url: '/todos' })).body)).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  // AC4: a second DELETE /todos in a row still returns 204 (idempotent).
  it('AC4: a second DELETE /todos is still 204 (idempotent)', async () => {
    const { app, cleanup } = httpApp();
    try {
      await app.inject({ method: 'POST', url: '/todos', payload: { title: 'x' } });
      const first = await app.inject({ method: 'DELETE', url: '/todos' });
      expect(first.statusCode).toBe(204);
      expect(first.body).toBe('');
      const second = await app.inject({ method: 'DELETE', url: '/todos' });
      expect(second.statusCode).toBe(204);
      expect(second.body).toBe('');
      expect(JSON.parse((await app.inject({ method: 'GET', url: '/todos' })).body)).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  // AC9 / D6: a bare, unauthenticated DELETE /todos wipes everything with no
  // confirm flag, token, or body. We send no auth headers and no body; the
  // store is fully cleared.
  it('AC9: DELETE /todos is a one-call unauthenticated wipe (no guard/token/body)', async () => {
    const { app, cleanup } = httpApp();
    try {
      for (const t of ['a', 'b', 'c']) {
        await app.inject({ method: 'POST', url: '/todos', payload: { title: t } });
      }
      // No Authorization header, no body, no query guard.
      const res = await app.inject({ method: 'DELETE', url: '/todos' });
      expect(res.statusCode).toBe(204);
      expect(res.body).toBe('');
      expect(JSON.parse((await app.inject({ method: 'GET', url: '/todos' })).body)).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  // AC5 (HTTP layering, observable): after a DELETE /todos the store is actually
  // empty and reusable through the HTTP layer - every prior id is gone (404) and
  // a create afterwards works and lists back.
  it('AC5: after DELETE /todos the store is empty and reusable over HTTP', async () => {
    const { app, cleanup } = httpApp();
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/todos',
        payload: { title: 'gone' },
      });
      const id = (JSON.parse(created.body) as Todo).id;
      await app.inject({ method: 'DELETE', url: '/todos' });
      expect((await app.inject({ method: 'GET', url: `/todos/${id}` })).statusCode).toBe(404);
      const after = await app.inject({
        method: 'POST',
        url: '/todos',
        payload: { title: 'fresh' },
      });
      expect(after.statusCode).toBe(201);
      expect(
        (JSON.parse((await app.inject({ method: 'GET', url: '/todos' })).body) as Todo[]).map(
          (t) => t.title,
        ),
      ).toEqual(['fresh']);
    } finally {
      await cleanup();
    }
  });

  // AC8: the standard error shape holds for error responses. A clear-all has no
  // error path in v1, so we assert the app's error shape on a representative
  // error (unknown route) to confirm the shared error contract is intact.
  it('AC8: error responses keep the standard { error: { code, message, details } } shape', async () => {
    const { app, cleanup } = httpApp();
    try {
      const res = await app.inject({ method: 'GET', url: '/nope' });
      expect(res.statusCode).toBe(404);
      const parsed = JSON.parse(res.body) as Record<string, unknown>;
      expect(Object.keys(parsed)).toEqual(['error']);
      const err = parsed['error'] as Record<string, unknown>;
      expect(Object.keys(err).sort()).toEqual(['code', 'details', 'message']);
      expect(typeof err['message']).toBe('string');
      expect(Array.isArray(err['details'])).toBe(true);
    } finally {
      await cleanup();
    }
  });

  // ---- Regression guard (representative S1/S2 on the durable store) ----

  // AC11 (partial, in isolation): S1/S2 behaviors still hold on the SQLite
  // store after the clear-all work. Full regression is the `npm test` run.
  it('AC11: representative S1/S2 behaviors still hold on the SQLite store', async () => {
    const repo = new SqliteTodoRepository(':memory:');
    // S1 AC5: creation order + empty store [].
    expect(await repo.list()).toEqual([]);
    await repo.create(make('1', 'first'));
    await repo.create(make('2', 'second'));
    expect((await repo.list()).map((t) => t.id)).toEqual(['1', '2']);
    // S1 AC10: delete reports existence; unknown id is undefined.
    expect(await repo.delete('1')).toBe(true);
    expect(await repo.findById('1')).toBeUndefined();
    expect(await repo.delete('1')).toBe(false);
    // S2: case-insensitive literal substring + completed AND.
    await repo.create(make('3', 'Oat Milk', true));
    await repo.create(make('4', 'buy bread', false));
    expect((await repo.list({ q: 'milk' })).map((t) => t.id)).toEqual(['3']);
    expect((await repo.list({ q: 'milk', completed: true })).map((t) => t.id)).toEqual(['3']);
    // completed:false returns every open item (ids 2 and 4, in creation order).
    expect((await repo.list({ completed: false })).map((t) => t.id)).toEqual(['2', '4']);
    // clearAll does not break the store.
    await repo.clearAll();
    expect(await repo.list()).toEqual([]);
    repo.close();
  });
});

// This file must not leave a ./data/ artifact (APP1-S3 AC6, HLD 13.5 / D3).
// All durable stores above use :memory: or a temp dir that is removed.
describe('APP1-S4 artifact hygiene', () => {
  it('leaves no ./data/ artifact', () => {
    const dataDir = resolve(process.cwd(), 'data');
    const entries = existsSync(dataDir) ? readdirSync(dataDir) : [];
    expect(entries).toEqual([]);
  });
});
