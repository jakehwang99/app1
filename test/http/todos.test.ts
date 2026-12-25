import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../../src/app.js';
import { SqliteTodoRepository } from '../../src/todos/sqlite-repository.js';
import type { ErrorBody } from '../../src/http-errors.js';
import type { Todo } from '../../src/todos/types.js';

// Typed JSON parse for assertions; T describes the expected response shape.
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
function body<T>(res: LightMyRequestResponse): T {
  return JSON.parse(res.body) as T;
}

function errorBody(res: LightMyRequestResponse): ErrorBody {
  return body<ErrorBody>(res);
}

describe('/todos HTTP API', () => {
  let app: FastifyInstance;
  let clock: number;
  let seq: number;
  let repo: SqliteTodoRepository;
  let dbPath: string;

  beforeEach(() => {
    clock = Date.parse('2026-01-01T00:00:00.000Z');
    seq = 0;
    // Isolate every app on its own temp-file database so test files do not share
    // the run default (a file on disk). The temp file is removed after each test,
    // so no artifact is left under ./data/ (APP1-S3 AC6, HLD 13.5 / D3).
    dbPath = join(
      tmpdir(),
      `app1-todos-${String(Date.now())}-${Math.random().toString(16).slice(2)}.db`,
    );
    repo = new SqliteTodoRepository(dbPath);
    app = buildApp({
      now: () => new Date(clock),
      newId: () => `todo-${String(++seq)}`,
      repository: repo,
    });
  });

  afterEach(async () => {
    await app.close();
    repo.close();
    try {
      rmSync(dbPath);
    } catch {
      // The file may already be gone; ignore.
    }
  });

  async function create(payload: unknown): Promise<LightMyRequestResponse> {
    return app.inject({ method: 'POST', url: '/todos', payload: payload as object });
  }

  async function createOk(title: string): Promise<Todo> {
    const res = await create({ title });
    return body<Todo>(res);
  }

  describe('POST /todos', () => {
    it('AC1: creates an open item and returns 201 with the full shape', async () => {
      const res = await create({ title: 'x' });
      expect(res.statusCode).toBe(201);
      expect(res.headers['content-type']).toMatch(/application\/json/);
      expect(body<Todo>(res)).toEqual({
        id: 'todo-1',
        title: 'x',
        completed: false,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      });
    });

    it('AC2: creates a completed item when completed is true', async () => {
      const res = await create({ title: 'done already', completed: true });
      expect(res.statusCode).toBe(201);
      expect(body<Todo>(res).completed).toBe(true);
    });

    it('trims the title on create', async () => {
      const res = await create({ title: '  padded  ' });
      expect(body<Todo>(res).title).toBe('padded');
    });

    it('AC3: rejects a missing title with 400 VALIDATION_ERROR', async () => {
      const res = await create({ completed: true });
      expect(res.statusCode).toBe(400);
      expect(errorBody(res).error.code).toBe('VALIDATION_ERROR');
    });

    it('AC3: rejects an empty title with 400 VALIDATION_ERROR', async () => {
      const res = await create({ title: '' });
      expect(res.statusCode).toBe(400);
      expect(errorBody(res).error.code).toBe('VALIDATION_ERROR');
    });

    it('AC3: rejects a whitespace-only title with 400 VALIDATION_ERROR', async () => {
      const res = await create({ title: '   \t ' });
      expect(res.statusCode).toBe(400);
      expect(errorBody(res).error.code).toBe('VALIDATION_ERROR');
    });

    it('AC3: rejects a 201-character title with 400 VALIDATION_ERROR', async () => {
      const res = await create({ title: 'a'.repeat(201) });
      expect(res.statusCode).toBe(400);
      expect(errorBody(res).error.code).toBe('VALIDATION_ERROR');
    });

    it('AC3: accepts a 200-character title', async () => {
      const res = await create({ title: 'a'.repeat(200) });
      expect(res.statusCode).toBe(201);
    });

    it('AC4: rejects unknown body fields with 400 VALIDATION_ERROR', async () => {
      const res = await create({ title: 'x', priority: 'high' });
      expect(res.statusCode).toBe(400);
      expect(errorBody(res).error.code).toBe('VALIDATION_ERROR');
    });

    it('AC4: rejects invalid JSON with 400 VALIDATION_ERROR', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/todos',
        headers: { 'content-type': 'application/json' },
        payload: '{"title":',
      });
      expect(res.statusCode).toBe(400);
      expect(errorBody(res).error.code).toBe('VALIDATION_ERROR');
    });

    it('rejects a non-string title without coercion', async () => {
      const res = await create({ title: 5 });
      expect(res.statusCode).toBe(400);
      expect(errorBody(res).error.code).toBe('VALIDATION_ERROR');
    });

    it('rejects a string "true" for completed (no coercion in bodies)', async () => {
      const res = await create({ title: 'x', completed: 'true' });
      expect(res.statusCode).toBe(400);
      expect(errorBody(res).error.code).toBe('VALIDATION_ERROR');
    });

    it('includes details for schema failures', async () => {
      const res = await create({ title: 5 });
      expect(errorBody(res).error.details).toEqual([{ field: 'title', message: 'must be string' }]);
    });
  });

  describe('GET /todos', () => {
    it('AC5: returns [] for an empty store', async () => {
      const res = await app.inject({ method: 'GET', url: '/todos' });
      expect(res.statusCode).toBe(200);
      expect(body<Todo[]>(res)).toEqual([]);
    });

    it('AC5: returns all items in creation order', async () => {
      await createOk('first');
      await createOk('second');
      await createOk('third');
      const res = await app.inject({ method: 'GET', url: '/todos' });
      expect(res.statusCode).toBe(200);
      expect(body<Todo[]>(res).map((t) => t.title)).toEqual(['first', 'second', 'third']);
    });
  });

  describe('GET /todos/:id', () => {
    it('AC6: returns 200 and the item', async () => {
      const created = await createOk('read me');
      const res = await app.inject({ method: 'GET', url: `/todos/${created.id}` });
      expect(res.statusCode).toBe(200);
      expect(body<Todo>(res)).toEqual(created);
    });

    it('AC6: returns 404 NOT_FOUND for an unknown id', async () => {
      const res = await app.inject({ method: 'GET', url: '/todos/does-not-exist' });
      expect(res.statusCode).toBe(404);
      expect(errorBody(res).error.code).toBe('NOT_FOUND');
    });

    it('AC6: returns 404 NOT_FOUND for a malformed id', async () => {
      const res = await app.inject({ method: 'GET', url: '/todos/%20%20' });
      expect(res.statusCode).toBe(404);
      expect(errorBody(res).error.code).toBe('NOT_FOUND');
    });
  });

  describe('PATCH /todos/:id', () => {
    it('AC7: updates title and completed, bumps updatedAt, keeps createdAt', async () => {
      const created = await createOk('old');
      clock += 60_000;
      const res = await app.inject({
        method: 'PATCH',
        url: `/todos/${created.id}`,
        payload: { title: ' new ', completed: true },
      });
      expect(res.statusCode).toBe(200);
      const updated = body<Todo>(res);
      expect(updated).toEqual({
        id: created.id,
        title: 'new',
        completed: true,
        createdAt: created.createdAt,
        updatedAt: '2026-01-01T00:01:00.000Z',
      });
    });

    it('AC7: updates only completed when title is absent', async () => {
      const created = await createOk('keep');
      const res = await app.inject({
        method: 'PATCH',
        url: `/todos/${created.id}`,
        payload: { completed: true },
      });
      expect(res.statusCode).toBe(200);
      expect(body<Todo>(res).title).toBe('keep');
    });

    it('AC7: updatedAt changes even when the clock has not moved', async () => {
      const created = await createOk('same ms');
      const res = await app.inject({
        method: 'PATCH',
        url: `/todos/${created.id}`,
        payload: { completed: true },
      });
      expect(body<Todo>(res).updatedAt > created.updatedAt).toBe(true);
    });

    it('AC8: empty body returns 400 VALIDATION_ERROR', async () => {
      const created = await createOk('x');
      const res = await app.inject({
        method: 'PATCH',
        url: `/todos/${created.id}`,
        payload: {},
      });
      expect(res.statusCode).toBe(400);
      expect(errorBody(res).error.code).toBe('VALIDATION_ERROR');
    });

    it('AC8: no recognized fields returns 400 VALIDATION_ERROR', async () => {
      const created = await createOk('x');
      const res = await app.inject({
        method: 'PATCH',
        url: `/todos/${created.id}`,
        payload: { priority: 'high' },
      });
      expect(res.statusCode).toBe(400);
      expect(errorBody(res).error.code).toBe('VALIDATION_ERROR');
    });

    it('AC8: unknown id returns 404 NOT_FOUND', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: '/todos/missing',
        payload: { completed: true },
      });
      expect(res.statusCode).toBe(404);
      expect(errorBody(res).error.code).toBe('NOT_FOUND');
    });

    it('AC9: applies the same title rules as create', async () => {
      const created = await createOk('x');
      for (const title of ['', '   ', 'a'.repeat(201)]) {
        const res = await app.inject({
          method: 'PATCH',
          url: `/todos/${created.id}`,
          payload: { title },
        });
        expect(res.statusCode).toBe(400);
        expect(errorBody(res).error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('rejects a non-boolean completed with 400', async () => {
      const created = await createOk('x');
      const res = await app.inject({
        method: 'PATCH',
        url: `/todos/${created.id}`,
        payload: { completed: 'yes' },
      });
      expect(res.statusCode).toBe(400);
    });

    it('rejects a PATCH with no body at all with 400 VALIDATION_ERROR', async () => {
      const created = await createOk('x');
      const res = await app.inject({ method: 'PATCH', url: `/todos/${created.id}` });
      expect(res.statusCode).toBe(400);
      expect(errorBody(res).error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('DELETE /todos/:id', () => {
    it('AC10: returns 204 with no body, then GET returns 404', async () => {
      const created = await createOk('bye');
      const res = await app.inject({ method: 'DELETE', url: `/todos/${created.id}` });
      expect(res.statusCode).toBe(204);
      expect(res.body).toBe('');

      const after = await app.inject({ method: 'GET', url: `/todos/${created.id}` });
      expect(after.statusCode).toBe(404);
    });

    it('AC10: deleting an unknown id returns 404 NOT_FOUND', async () => {
      const res = await app.inject({ method: 'DELETE', url: '/todos/missing' });
      expect(res.statusCode).toBe(404);
      expect(errorBody(res).error.code).toBe('NOT_FOUND');
    });

    it('AC10: deleting twice returns 404 on the second call', async () => {
      const created = await createOk('x');
      await app.inject({ method: 'DELETE', url: `/todos/${created.id}` });
      const again = await app.inject({ method: 'DELETE', url: `/todos/${created.id}` });
      expect(again.statusCode).toBe(404);
    });
  });

  describe('DELETE /todos (clear all, APP1-S4)', () => {
    it('AC1: returns 204 with no body when the store has items', async () => {
      await createOk('first');
      await createOk('second');
      const res = await app.inject({ method: 'DELETE', url: '/todos' });
      expect(res.statusCode).toBe(204);
      expect(res.body).toBe('');
    });

    it('AC2: after clear, GET /todos returns 200 []', async () => {
      await createOk('first');
      await createOk('second');
      await app.inject({ method: 'DELETE', url: '/todos' });
      const res = await app.inject({ method: 'GET', url: '/todos' });
      expect(res.statusCode).toBe(200);
      expect(body<Todo[]>(res)).toEqual([]);
    });

    it('AC3: clearing an empty store returns 204 (not 404/500)', async () => {
      const res = await app.inject({ method: 'DELETE', url: '/todos' });
      expect(res.statusCode).toBe(204);
      expect(res.body).toBe('');
      // And the store is still empty afterwards.
      expect(body<Todo[]>(await app.inject({ method: 'GET', url: '/todos' }))).toEqual([]);
    });

    it('AC4: a second DELETE /todos is still 204 (idempotent)', async () => {
      await createOk('first');
      const first = await app.inject({ method: 'DELETE', url: '/todos' });
      expect(first.statusCode).toBe(204);
      const second = await app.inject({ method: 'DELETE', url: '/todos' });
      expect(second.statusCode).toBe(204);
      expect(second.body).toBe('');
      expect(body<Todo[]>(await app.inject({ method: 'GET', url: '/todos' }))).toEqual([]);
    });

    it('AC5: the route clears through the service (store is actually empty)', async () => {
      await createOk('a');
      await createOk('b');
      await createOk('c');
      await app.inject({ method: 'DELETE', url: '/todos' });
      // Every prior id is now gone; the store is empty and reusable.
      for (const id of ['todo-1', 'todo-2', 'todo-3']) {
        expect((await app.inject({ method: 'GET', url: `/todos/${id}` })).statusCode).toBe(404);
      }
      // The store is reusable, not broken: a create after the clear works.
      const after = await createOk('after clear');
      expect(
        body<Todo[]>(await app.inject({ method: 'GET', url: '/todos' })).map((t) => t.title),
      ).toEqual(['after clear']);
      expect(after.id).toBe('todo-4');
    });

    it('AC7: clear-all is a one-call, unauthenticated local wipe (no body, no guard)', async () => {
      // No confirm flag, token, or body is required; a bare DELETE wipes everything.
      await createOk('plain');
      const res = await app.inject({ method: 'DELETE', url: '/todos' });
      expect(res.statusCode).toBe(204);
      expect(res.body).toBe('');
    });
  });

  describe('unknown routes', () => {
    it('AC11: returns 404 NOT_FOUND in the standard shape', async () => {
      const res = await app.inject({ method: 'GET', url: '/nope' });
      expect(res.statusCode).toBe(404);
      expect(errorBody(res)).toEqual({
        error: { code: 'NOT_FOUND', message: 'Route GET /nope not found', details: [] },
      });
    });

    it('AC11: unknown method on a known path returns 404 NOT_FOUND', async () => {
      const res = await app.inject({ method: 'PUT', url: '/todos/x' });
      expect(res.statusCode).toBe(404);
      expect(errorBody(res).error.code).toBe('NOT_FOUND');
    });
  });

  describe('GET /todos search (APP1-S2)', () => {
    async function seedSearch(): Promise<void> {
      await createOk('Buy Milk');
      await create({ title: 'buy bread', completed: true });
      await create({ title: 'oat MILK', completed: true });
      await createOk('walk dog');
    }

    it('AC1: q matches titles containing the substring in any case, and no others', async () => {
      await seedSearch();
      const res = await app.inject({ method: 'GET', url: '/todos?q=milk' });
      expect(res.statusCode).toBe(200);
      expect(body<Todo[]>(res).map((t) => t.title)).toEqual(['Buy Milk', 'oat MILK']);

      const upper = await app.inject({ method: 'GET', url: '/todos?q=MILK' });
      expect(upper.statusCode).toBe(200);
      expect(body<Todo[]>(upper).map((t) => t.title)).toEqual(['Buy Milk', 'oat MILK']);
    });

    it('AC2: completed=true returns only completed, completed=false returns only open', async () => {
      await seedSearch();
      expect((await app.inject({ method: 'GET', url: '/todos?completed=true' })).statusCode).toBe(
        200,
      );
      expect(
        body<Todo[]>(await app.inject({ method: 'GET', url: '/todos?completed=true' })).map(
          (t) => t.title,
        ),
      ).toEqual(['buy bread', 'oat MILK']);
      expect(
        body<Todo[]>(await app.inject({ method: 'GET', url: '/todos?completed=false' })).map(
          (t) => t.title,
        ),
      ).toEqual(['Buy Milk', 'walk dog']);
    });

    it('AC3: q and completed are AND-combined', async () => {
      await seedSearch();
      expect(
        body<Todo[]>(await app.inject({ method: 'GET', url: '/todos?q=milk&completed=false' })).map(
          (t) => t.title,
        ),
      ).toEqual(['Buy Milk']);
      expect(
        body<Todo[]>(await app.inject({ method: 'GET', url: '/todos?q=milk&completed=true' })).map(
          (t) => t.title,
        ),
      ).toEqual(['oat MILK']);
    });

    it('AC4: with no params GET /todos behaves as in APP1-S1 AC5', async () => {
      await createOk('one');
      await createOk('two');
      const res = await app.inject({ method: 'GET', url: '/todos' });
      expect(res.statusCode).toBe(200);
      expect(body<Todo[]>(res).map((t) => t.title)).toEqual(['one', 'two']);
    });

    it('AC5: surrounding whitespace on q is trimmed before matching', async () => {
      await seedSearch();
      const res = await app.inject({ method: 'GET', url: '/todos?q=%20milk%20' });
      expect(res.statusCode).toBe(200);
      expect(body<Todo[]>(res).map((t) => t.title)).toEqual(['Buy Milk', 'oat MILK']);
    });

    it('AC6: an empty or whitespace-only q returns 400 VALIDATION_ERROR', async () => {
      for (const url of ['/todos?q=', '/todos?q=%20', '/todos?q=%20%20%09']) {
        const res = await app.inject({ method: 'GET', url });
        expect(res.statusCode).toBe(400);
        expect(errorBody(res).error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('AC7: a q longer than 200 chars after trimming returns 400 VALIDATION_ERROR', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/todos?q=${encodeURIComponent('a'.repeat(201))}`,
      });
      expect(res.statusCode).toBe(400);
      expect(errorBody(res).error.code).toBe('VALIDATION_ERROR');
    });

    it('AC7: a 200-char q after trimming is accepted', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/todos?q=${encodeURIComponent('a'.repeat(200))}`,
      });
      expect(res.statusCode).toBe(200);
      expect(body<Todo[]>(res)).toEqual([]);
    });

    it('AC8: completed values other than true/false return 400 VALIDATION_ERROR', async () => {
      for (const value of ['TRUE', '1', 'yes', '']) {
        const res = await app.inject({
          method: 'GET',
          url: `/todos?completed=${encodeURIComponent(value)}`,
        });
        expect(res.statusCode).toBe(400);
        expect(errorBody(res).error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('AC9: repeated q or completed params return 400 VALIDATION_ERROR', async () => {
      const qRes = await app.inject({ method: 'GET', url: '/todos?q=milk&q=bread' });
      expect(qRes.statusCode).toBe(400);
      expect(errorBody(qRes).error.code).toBe('VALIDATION_ERROR');

      const completedRes = await app.inject({
        method: 'GET',
        url: '/todos?completed=true&completed=false',
      });
      expect(completedRes.statusCode).toBe(400);
      expect(errorBody(completedRes).error.code).toBe('VALIDATION_ERROR');
    });

    it('AC10: unknown query params are ignored and do not change results', async () => {
      await createOk('milk please');
      await createOk('bread');
      const res = await app.inject({ method: 'GET', url: '/todos?q=milk&foo=bar&sort=asc' });
      expect(res.statusCode).toBe(200);
      expect(body<Todo[]>(res).map((t) => t.title)).toEqual(['milk please']);
    });

    it('AC11: regex and LIKE metacharacters are treated literally', async () => {
      await createOk('100% done_ok*really \\ a.b (x)');
      expect(
        body<Todo[]>(await app.inject({ method: 'GET', url: '/todos?q=%25' })).map((t) => t.title),
      ).toEqual(['100% done_ok*really \\ a.b (x)']);
      expect(
        body<Todo[]>(await app.inject({ method: 'GET', url: '/todos?q=%5C' })).map((t) => t.title),
      ).toEqual(['100% done_ok*really \\ a.b (x)']);
      expect(
        body<Todo[]>(await app.inject({ method: 'GET', url: '/todos?q=.*' })).map((t) => t.title),
      ).toEqual([]);
      expect(
        body<Todo[]>(await app.inject({ method: 'GET', url: '/todos?q=(x)' })).map((t) => t.title),
      ).toEqual(['100% done_ok*really \\ a.b (x)']);
    });

    it('AC12: results keep creation order', async () => {
      await seedSearch();
      expect(
        body<Todo[]>(await app.inject({ method: 'GET', url: '/todos?completed=true' })).map(
          (t) => t.title,
        ),
      ).toEqual(['buy bread', 'oat MILK']);
    });

    it('AC13: no matches returns 200 with [], not 404', async () => {
      await seedSearch();
      const res = await app.inject({ method: 'GET', url: '/todos?q=zzz' });
      expect(res.statusCode).toBe(200);
      expect(body<Todo[]>(res)).toEqual([]);
    });
  });

  it('AC12: every error response has the standard error shape', async () => {
    const responses = [
      await create({}),
      await app.inject({ method: 'GET', url: '/todos/missing' }),
      await app.inject({ method: 'PATCH', url: '/todos/missing', payload: { completed: true } }),
      await app.inject({ method: 'DELETE', url: '/todos/missing' }),
      await app.inject({ method: 'GET', url: '/nope' }),
    ];
    for (const res of responses) {
      const parsed = body<Record<string, unknown>>(res);
      expect(Object.keys(parsed)).toEqual(['error']);
      const err = parsed['error'] as Record<string, unknown>;
      expect(Object.keys(err).sort()).toEqual(['code', 'details', 'message']);
      expect(typeof err['message']).toBe('string');
      expect(Array.isArray(err['details'])).toBe(true);
    }
  });
});
