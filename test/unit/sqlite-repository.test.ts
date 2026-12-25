import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteTodoRepository } from '../../src/todos/sqlite-repository.js';
import { repositoryContractSuite } from './in-memory-repository.test.js';

/**
 * SQLite-backed repository (APP1-S3, epic APP1-E4).
 *
 * The shared repository-contract suite (exported from the in-memory test) runs
 * against the SQLite store so a durable store is proven to match in-memory
 * behavior (HLD 15 / D9). Additional cases cover durability across a restart
 * (APP1-S3 AC8) and the `clearAll` transaction.
 *
 * Tests use a temp-file database (no live server, no network) and never touch
 * `./data/` (APP1-S3 AC6, HLD 13.5 / D3); the temp dir is removed in `afterAll`.
 */

// --- Shared contract suite: the durable store must match in-memory behavior. ---
repositoryContractSuite('SqliteTodoRepository', () => new SqliteTodoRepository(':memory:'));

describe('SqliteTodoRepository durability', () => {
  let dir: string;
  let dbPath: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'app1-sqlite-dur-'));
    dbPath = join(dir, 'todos.db');
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('persists an item across a close/reopen on the same file path', async () => {
    const first = new SqliteTodoRepository(dbPath);
    await first.create({
      id: 'persist-1',
      title: 'buy milk',
      completed: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    first.close();

    // A fresh store on the same path sees the previously written row.
    const reopened = new SqliteTodoRepository(dbPath);
    const found = await reopened.findById('persist-1');
    expect(found).toEqual({
      id: 'persist-1',
      title: 'buy milk',
      completed: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    reopened.close();
  });

  it('clearAll removes every row and the store is reusable', async () => {
    const repo = new SqliteTodoRepository(dbPath);
    await repo.create({
      id: 'a',
      title: 'one',
      completed: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    await repo.create({
      id: 'b',
      title: 'two',
      completed: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    await repo.clearAll();
    expect(await repo.list()).toEqual([]);
    expect(await repo.findById('a')).toBeUndefined();
    // Reusable after a clear.
    await repo.create({
      id: 'c',
      title: 'three',
      completed: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    expect((await repo.list()).map((t) => t.id)).toEqual(['c']);
    repo.close();
  });

  // AC6 (APP1-S4): the durable clear is transactional, so the store is never
  // half-cleared. A repeated clearAll on an empty store is a no-op that leaves the
  // store reusable.
  it('clearAll is idempotent and atomic on the durable store', async () => {
    const repo = new SqliteTodoRepository(dbPath);
    await repo.create({
      id: 'x',
      title: 'one',
      completed: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    await repo.clearAll();
    expect(await repo.list()).toEqual([]);
    // Second clear on an empty store is a no-op (atomic, no error).
    await expect(repo.clearAll()).resolves.toBeUndefined();
    expect(await repo.list()).toEqual([]);
    // Reusable after clears.
    await repo.create({
      id: 'y',
      title: 'two',
      completed: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    expect((await repo.list()).map((t) => t.id)).toEqual(['y']);
    repo.close();
  });
});
