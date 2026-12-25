import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryTodoRepository } from '../../src/todos/in-memory-repository.js';
import type { TodoRepository } from '../../src/todos/repository.js';
import type { Todo } from '../../src/todos/types.js';

/**
 * Shared repository-contract suite (HLD section 8, APP1-S3 AC5 / D9).
 *
 * This is the "filter contract" suite that a future durable store must satisfy.
 * It is parameterized over a factory that produces a fresh repository, so the
 * exact same assertions run against every `TodoRepository` implementation
 * (in-memory and SQLite). It proves the durable store reproduces in-memory
 * behavior: creation order, case-insensitive literal `q`, `completed` AND,
 * "returns copies", duplicate-id rejection, and `clearAll`.
 */
export function repositoryContractSuite(name: string, makeRepo: () => TodoRepository): void {
  describe(name, () => {
    let repo: TodoRepository;

    beforeEach(() => {
      repo = makeRepo();
    });

    it('creates and finds an item by id', async () => {
      await repo.create(make('1', 'buy milk'));
      expect(await repo.findById('1')).toEqual(make('1', 'buy milk'));
    });

    it('returns undefined for an unknown id', async () => {
      expect(await repo.findById('nope')).toBeUndefined();
    });

    it('rejects duplicate ids', async () => {
      await repo.create(make('1', 'a'));
      await expect(repo.create(make('1', 'b'))).rejects.toThrow('duplicate todo id 1');
    });

    it('lists items in creation order', async () => {
      await repo.create(make('b', 'second'));
      await repo.create(make('a', 'first'));
      await repo.create(make('c', 'third'));
      expect((await repo.list()).map((t) => t.id)).toEqual(['b', 'a', 'c']);
    });

    it('lists an empty store as []', async () => {
      expect(await repo.list()).toEqual([]);
    });

    it('updates only the provided fields', async () => {
      await repo.create(make('1', 'old', false));
      const updated = await repo.update('1', {
        completed: true,
        updatedAt: '2026-02-02T00:00:00.000Z',
      });
      expect(updated).toEqual({
        id: '1',
        title: 'old',
        completed: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-02-02T00:00:00.000Z',
      });
    });

    it('returns undefined when updating an unknown id', async () => {
      expect(await repo.update('nope', { title: 'x' })).toBeUndefined();
    });

    it('deletes an item and reports whether it existed', async () => {
      await repo.create(make('1', 'a'));
      expect(await repo.delete('1')).toBe(true);
      expect(await repo.findById('1')).toBeUndefined();
      expect(await repo.delete('1')).toBe(false);
    });

    it('returns copies so callers cannot mutate stored items', async () => {
      await repo.create(make('1', 'a'));
      const found = await repo.findById('1');
      if (!found) throw new Error('expected item');
      found.title = 'mutated';
      expect((await repo.findById('1'))?.title).toBe('a');
    });

    it('clears the store and remains usable', async () => {
      await repo.create(make('1', 'a'));
      await repo.create(make('2', 'b'));
      await repo.clearAll();
      expect(await repo.list()).toEqual([]);
      expect(await repo.findById('1')).toBeUndefined();
      // The store is reusable, not broken: a subsequent create/list works.
      await repo.create(make('3', 'c'));
      expect((await repo.list()).map((t) => t.id)).toEqual(['3']);
    });

    it('clearAll is idempotent (calling it twice is fine)', async () => {
      await repo.create(make('1', 'a'));
      await repo.clearAll();
      await expect(repo.clearAll()).resolves.toBeUndefined();
      expect(await repo.list()).toEqual([]);
    });

    describe('filter contract (HLD section 8)', () => {
      beforeEach(async () => {
        await repo.create(make('1', 'Buy Milk', false));
        await repo.create(make('2', 'buy bread', true));
        await repo.create(make('3', 'oat MILK', true));
        await repo.create(make('4', 'walk dog', false));
      });

      it('matches q case-insensitively as a substring', async () => {
        expect((await repo.list({ q: 'milk' })).map((t) => t.id)).toEqual(['1', '3']);
        expect((await repo.list({ q: 'MILK' })).map((t) => t.id)).toEqual(['1', '3']);
      });

      it('filters by completed=true and completed=false', async () => {
        expect((await repo.list({ completed: true })).map((t) => t.id)).toEqual(['2', '3']);
        expect((await repo.list({ completed: false })).map((t) => t.id)).toEqual(['1', '4']);
      });

      it('ANDs q and completed', async () => {
        expect((await repo.list({ q: 'milk', completed: false })).map((t) => t.id)).toEqual(['1']);
        expect((await repo.list({ q: 'milk', completed: true })).map((t) => t.id)).toEqual(['3']);
      });

      it('treats regex and LIKE metacharacters literally', async () => {
        await repo.create(make('5', '100% done_ok*really \\ a.b (x)'));
        expect((await repo.list({ q: '%' })).map((t) => t.id)).toEqual(['5']);
        expect((await repo.list({ q: '_' })).map((t) => t.id)).toEqual(['5']);
        expect((await repo.list({ q: '*' })).map((t) => t.id)).toEqual(['5']);
        expect((await repo.list({ q: '\\' })).map((t) => t.id)).toEqual(['5']);
        expect(await repo.list({ q: '.*' })).toEqual([]);
        expect((await repo.list({ q: '(x)' })).map((t) => t.id)).toEqual(['5']);
      });

      it('returns [] when nothing matches', async () => {
        expect(await repo.list({ q: 'zzz' })).toEqual([]);
      });

      it('keeps creation order under filters', async () => {
        expect((await repo.list({ completed: true })).map((t) => t.id)).toEqual(['2', '3']);
      });
    });
  });
}

function make(id: string, title: string, completed = false, at = '2026-01-01T00:00:00.000Z'): Todo {
  return { id, title, completed, createdAt: at, updatedAt: at };
}

repositoryContractSuite('InMemoryTodoRepository', () => new InMemoryTodoRepository());
