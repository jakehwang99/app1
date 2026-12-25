/**
 * INDEPENDENT E2E verification for APP1-S3 (Durable persistence behind
 * TodoRepository). Written from the APP1-S3 acceptance criteria, NOT from the
 * implementation. Kept in its own file so it does not collide with the coder's
 * suite; it adds evidence on top of `npm test`.
 *
 * Scope: S3 only (S4 clear-all is out of scope this pass).
 */
import { describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { InMemoryTodoRepository } from '../../src/todos/in-memory-repository.js';
import { SqliteTodoRepository } from '../../src/todos/sqlite-repository.js';
import type { TodoRepository } from '../../src/todos/repository.js';
import type { Todo } from '../../src/todos/types.js';
import { buildApp } from '../../src/app.js';

const at = '2026-01-01T00:00:00.000Z';
function make(id: string, title: string, completed = false): Todo {
  return { id, title, completed, createdAt: at, updatedAt: at };
}

// AC2 / AC5: a parameterized contract run over BOTH repositories. This proves the
// durable store reproduces the in-memory behavior (creation order, case-insensitive
// literal q, completed AND, returns copies, duplicate-id rejection, empty store []).
function runBoth(
  body: (repo: TodoRepository) => Promise<void>,
  inMemoryName = 'InMemoryTodoRepository',
  sqliteName = 'SqliteTodoRepository',
): void {
  // The label falls back to a source snippet when the function has no name.
  const rawName: string | undefined = (body as { name?: string }).name;
  const label = rawName ?? body.toString().slice(0, 40);
  describe(`(both repos) ${label}`, () => {
    it(inMemoryName, async () => {
      const repo = new InMemoryTodoRepository();
      await body(repo);
    });
    it(sqliteName, async () => {
      const repo = new SqliteTodoRepository(':memory:');
      try {
        await body(repo);
      } finally {
        repo.close();
      }
    });
  });
}

describe('APP1-S3 independent verification', () => {
  // AC1: interface gains clearAll() and both repos implement it without changing
  // existing behavior. (Behavior of existing methods is covered by the contract run
  // below; here we assert the shape.)
  it('AC1: TodoRepository declares clearAll and both repos implement it', async () => {
    const inMem = new InMemoryTodoRepository();
    const sqlite = new SqliteTodoRepository(':memory:');
    // No compile error means the interface has clearAll; at runtime both expose it.
    expect(typeof inMem.clearAll).toBe('function');
    expect(typeof sqlite.clearAll).toBe('function');
    // Existing methods unchanged in shape.
    for (const m of ['list', 'findById', 'create', 'update', 'delete']) {
      expect(typeof (inMem as unknown as Record<string, unknown>)[m]).toBe('function');
      expect(typeof (sqlite as unknown as Record<string, unknown>)[m]).toBe('function');
    }
    // clearAll returns a resolved void (idempotent, store reusable) on both.
    await inMem.create(make('1', 'a'));
    await sqlite.create(make('1', 'a'));
    await expect(inMem.clearAll()).resolves.toBeUndefined();
    await expect(sqlite.clearAll()).resolves.toBeUndefined();
    expect(await inMem.list()).toEqual([]);
    expect(await sqlite.list()).toEqual([]);
    sqlite.close();
  });

  // AC2: SqliteTodoRepository implements all five methods + clearAll and passes the
  // shared contract. The contract body below runs against both repos (AC5).
  it('AC2: SqliteTodoRepository implements the full interface', () => {
    const sqlite = new SqliteTodoRepository(':memory:');
    const impl = sqlite as unknown as Record<string, unknown>;
    for (const m of ['list', 'findById', 'create', 'update', 'delete', 'clearAll']) {
      expect(typeof impl[m]).toBe('function');
    }
    sqlite.close();
  });

  // AC3 / AC5: the durable store reproduces the HLD section 8 search contract
  // exactly (literal metacharacters, case-insensitive, creation order, completed
  // AND), identical to in-memory. These run over BOTH repos to satisfy AC5.
  const searchContract = async (repo: TodoRepository) => {
    await repo.create(make('1', 'Buy Milk', false));
    await repo.create(make('2', 'buy bread', true));
    await repo.create(make('3', 'oat MILK', true));
    await repo.create(make('4', 'walk dog', false));
    // Case-insensitive substring, both cases.
    expect((await repo.list({ q: 'milk' })).map((t) => t.id)).toEqual(['1', '3']);
    expect((await repo.list({ q: 'MILK' })).map((t) => t.id)).toEqual(['1', '3']);
    // completed AND.
    expect((await repo.list({ completed: true })).map((t) => t.id)).toEqual(['2', '3']);
    expect((await repo.list({ completed: false })).map((t) => t.id)).toEqual(['1', '4']);
    expect((await repo.list({ q: 'milk', completed: false })).map((t) => t.id)).toEqual(['1']);
    // Metacharacters literal: %, _, \, *, regex, parens.
    await repo.create(make('5', '100% done_ok*really \\ a.b (x)'));
    expect((await repo.list({ q: '%' })).map((t) => t.id)).toEqual(['5']);
    expect((await repo.list({ q: '_' })).map((t) => t.id)).toEqual(['5']);
    expect((await repo.list({ q: '*' })).map((t) => t.id)).toEqual(['5']);
    expect((await repo.list({ q: '\\' })).map((t) => t.id)).toEqual(['5']);
    expect(await repo.list({ q: '.*' })).toEqual([]); // no regex
    expect((await repo.list({ q: '(x)' })).map((t) => t.id)).toEqual(['5']);
    // Creation order preserved under filter.
    expect((await repo.list({ completed: true })).map((t) => t.id)).toEqual(['2', '3']);
    // Empty result is [].
    expect(await repo.list({ q: 'zzz' })).toEqual([]);
    // Returns copies: mutation of a returned item does not change the store.
    const found = await repo.findById('1');
    if (!found) throw new Error('expected item 1');
    found.title = 'MUTATED';
    expect((await repo.findById('1'))?.title).toBe('Buy Milk');
  };
  runBoth(searchContract);

  // AC4: duplicate id on create rejects with the existing "duplicate todo id <id>"
  // error, on the durable store specifically.
  it('AC4: SQLite create rejects a duplicate id with the existing error', async () => {
    const repo = new SqliteTodoRepository(':memory:');
    await repo.create(make('dup', 'one'));
    await expect(repo.create(make('dup', 'two'))).rejects.toThrow('duplicate todo id dup');
    // The store still holds exactly the first one.
    expect((await repo.list()).map((t) => t.id)).toEqual(['dup']);
    repo.close();
  });

  // AC6: in tests the SQLite store uses :memory: or a temp file; no live server and
  // no artifact under ./data/. This whole suite has created no ./data/ file.
  it('AC6: this suite created no ./data/ artifact', () => {
    const dataDir = resolve(process.cwd(), 'data');
    // The run default would create ./data/todos.db; nothing in this file should have.
    let entries: string[] = [];
    try {
      entries = rmSyncSafeList(dataDir);
    } catch {
      entries = [];
    }
    expect(entries).toEqual([]);
  });

  // AC7: buildApp run default is the SQLite store at ./data/todos.db (configurable
  // via TODO_DB_PATH); InMemoryTodoRepository is the test default (injected).
  // We verify the run default without writing to ./data/ by pointing TODO_DB_PATH at
  // a temp file, then confirm the injected in-memory path leaves no file.
  it('AC7: buildApp run default uses a SQLite store at TODO_DB_PATH (temp file)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'app1-buildapp-'));
    const dbPath = join(dir, 'todos.db');
    // Default (no repository option) => SqliteTodoRepository at the env path.
    const prev = process.env['TODO_DB_PATH'];
    process.env['TODO_DB_PATH'] = dbPath;
    let app;
    try {
      app = buildApp();
      const created = await app.inject({
        method: 'POST',
        url: '/todos',
        payload: { title: 'via default' },
      });
      expect(created.statusCode).toBe(201);
      const listed = await app.inject({ method: 'GET', url: '/todos' });
      expect((JSON.parse(listed.body) as Todo[]).map((t) => t.title)).toEqual(['via default']);
    } finally {
      await app.close();
      if (prev === undefined) delete process.env['TODO_DB_PATH'];
      else process.env['TODO_DB_PATH'] = prev;
      // The run default actually wrote a durable file at the path.
      expect(rmSyncSafeList(dir)).toContain('todos.db');
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('AC7: the default path is ./data/todos.db when TODO_DB_PATH is unset', () => {
    // The source constant must default to ./data/todos.db (D3). Read the constant
    // indirectly: buildApp with a temp cwd is overkill; assert via the repo default.
    // Instead verify the defaulting expression by pointing env unset and checking the
    // SqliteTodoRepository is constructed for the run default path shape.
    const prev = process.env['TODO_DB_PATH'];
    delete process.env['TODO_DB_PATH'];
    // Build app in a temp cwd so we never touch the real ./data/.
    const dir = mkdtempSync(join(tmpdir(), 'app1-default-'));
    const cwd = process.cwd();
    process.chdir(dir);
    try {
      buildApp(); // constructs SqliteTodoRepository at ./data/todos.db relative to cwd
      const entries = rmSyncSafeList(join(dir, 'data'));
      expect(entries).toContain('todos.db');
    } finally {
      process.chdir(cwd);
      if (prev !== undefined) process.env['TODO_DB_PATH'] = prev;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // AC8: data survives a restart — created item present after close/reopen on the
  // same file path.
  it('AC8: data survives close/reopen on the same file path', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'app1-restart-'));
    const dbPath = join(dir, 'todos.db');
    const first = new SqliteTodoRepository(dbPath);
    await first.create(make('r1', 'survive', false));
    await first.create(make('r2', 'survive too', true));
    first.close();

    const reopened = new SqliteTodoRepository(dbPath);
    expect((await reopened.list()).map((t) => t.id)).toEqual(['r1', 'r2']);
    expect((await reopened.findById('r1'))?.title).toBe('survive');
    expect((await reopened.findById('r2'))?.completed).toBe(true);
    reopened.close();

    rmSync(dir, { recursive: true, force: true });
  });

  // AC8b (durable through the real HTTP layer): create via inject on a temp DB,
  // close the app, reopen a new app on the same TODO_DB_PATH, read it back.
  it('AC8b: durable round-trip through the HTTP layer across a restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'app1-http-restart-'));
    const dbPath = join(dir, 'todos.db');
    const prev = process.env['TODO_DB_PATH'];
    process.env['TODO_DB_PATH'] = dbPath;
    try {
      const app1 = buildApp({ newId: () => 'http-1' });
      const res = await app1.inject({
        method: 'POST',
        url: '/todos',
        payload: { title: 'persisted over http' },
      });
      expect(res.statusCode).toBe(201);
      await app1.close();

      // Fresh process-equivalent: new app on the same file path.
      const app2 = buildApp();
      const listed = await app2.inject({ method: 'GET', url: '/todos' });
      expect((JSON.parse(listed.body) as Todo[]).map((t) => t.title)).toEqual([
        'persisted over http',
      ]);
      await app2.close();
    } finally {
      if (prev === undefined) delete process.env['TODO_DB_PATH'];
      else process.env['TODO_DB_PATH'] = prev;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // AC9: .gitignore contains data/ and package.json engines pins node >= 24.15.0.
  it('AC9: .gitignore contains data/ and engines pins node >= 24.15.0', () => {
    const gitignore = readFileSync(resolve(process.cwd(), '.gitignore'), 'utf8');
    expect(gitignore).toMatch(/(^|\n)\s*data\s*\/?(\s*$|\n)/);
    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as {
      engines?: { node?: string };
    };
    expect(pkg.engines?.node).toMatch(/>=\s*24\.15\.0/);
  });

  // AC10: S1/S2 ACs still pass — covered by the full `npm test` run; this file
  // additionally re-asserts a few representative S1/S2 behaviors on the SQLite
  // store so a regression is caught even in isolation.
  it('AC10: representative S1/S2 behaviors hold on the SQLite store', async () => {
    const repo = new SqliteTodoRepository(':memory:');
    // S1 AC5: creation order + empty store [].
    expect(await repo.list()).toEqual([]);
    await repo.create(make('1', 'first'));
    await repo.create(make('2', 'second'));
    expect((await repo.list()).map((t) => t.id)).toEqual(['1', '2']);
    // S1 AC6/AC10: delete reports existence, unknown id 404-equivalent (undefined).
    expect(await repo.delete('1')).toBe(true);
    expect(await repo.findById('1')).toBeUndefined();
    expect(await repo.delete('1')).toBe(false);
    // S2: case-insensitive literal substring + completed AND via the repo.
    await repo.create(make('3', 'Oat Milk', true));
    expect((await repo.list({ q: 'milk', completed: true })).map((t) => t.id)).toEqual(['3']);
    repo.close();
  });
});

// --- helpers ---
function rmSyncSafeList(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir);
}
