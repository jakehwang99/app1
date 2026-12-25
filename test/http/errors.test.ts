import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../../src/app.js';
import { SqliteTodoRepository } from '../../src/todos/sqlite-repository.js';
import { AppError, ErrorCode } from '../../src/errors.js';
import type { ErrorBody } from '../../src/http-errors.js';

function json(res: LightMyRequestResponse): ErrorBody {
  return JSON.parse(res.body) as ErrorBody;
}

describe('error format', () => {
  let app: FastifyInstance;
  let repo: SqliteTodoRepository;
  let dbPath: string;

  beforeEach(() => {
    // Each test uses its own temp-file database so the default (file-backed) store
    // never leaks data between tests or leaves an artifact under ./data/.
    dbPath = join(
      tmpdir(),
      `app1-errors-${String(Date.now())}-${Math.random().toString(16).slice(2)}.db`,
    );
    repo = new SqliteTodoRepository(dbPath);
    app = buildApp({ repository: repo });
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

  it('returns NOT_FOUND shape for an unknown route', async () => {
    const res = await app.inject({ method: 'GET', url: '/unknown' });
    expect(res.statusCode).toBe(404);
    expect(json(res)).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Route GET /unknown not found',
        details: [],
      },
    });
  });

  it('maps AppError to its status, code, message and details', async () => {
    app.get('/boom', () => {
      throw new AppError(409, ErrorCode.VALIDATION_ERROR, 'conflict', [
        { field: 'title', message: 'taken' },
      ]);
    });
    const res = await app.inject({ method: 'GET', url: '/boom' });
    expect(res.statusCode).toBe(409);
    expect(json(res)).toEqual({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'conflict',
        details: [{ field: 'title', message: 'taken' }],
      },
    });
  });

  it('maps schema validation failures to VALIDATION_ERROR with details', async () => {
    app.post('/thing', {
      schema: {
        body: {
          type: 'object',
          required: ['title'],
          properties: { title: { type: 'string' } },
          additionalProperties: false,
        },
      },
      handler: () => ({ ok: true }),
    });
    const res = await app.inject({
      method: 'POST',
      url: '/thing',
      payload: { title: 5 },
    });
    expect(res.statusCode).toBe(400);
    const body = json(res);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details.map((d) => d.field)).toContain('title');
  });

  it('maps invalid JSON to VALIDATION_ERROR', async () => {
    app.post('/thing', { handler: () => ({ ok: true }) });
    const res = await app.inject({
      method: 'POST',
      url: '/thing',
      headers: { 'content-type': 'application/json' },
      payload: '{"title":',
    });
    expect(res.statusCode).toBe(400);
    expect(json(res).error.code).toBe('VALIDATION_ERROR');
  });

  it('returns generic INTERNAL_ERROR for unhandled errors', async () => {
    app.get('/crash', () => {
      throw new Error('secret internal detail');
    });
    const res = await app.inject({ method: 'GET', url: '/crash' });
    expect(res.statusCode).toBe(500);
    expect(json(res)).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error', details: [] },
    });
  });
});
