import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../../src/app.js';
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

  beforeEach(() => {
    clock = Date.parse('2026-01-01T00:00:00.000Z');
    seq = 0;
    app = buildApp({
      now: () => new Date(clock),
      newId: () => `todo-${String(++seq)}`,
    });
  });

  afterEach(async () => {
    await app.close();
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
