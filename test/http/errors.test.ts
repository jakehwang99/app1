import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../../src/app.js';
import { AppError, ErrorCode } from '../../src/errors.js';
import type { ErrorBody } from '../../src/http-errors.js';

function json(res: LightMyRequestResponse): ErrorBody {
  return JSON.parse(res.body) as ErrorBody;
}

describe('error format', () => {
  let app: FastifyInstance;

  beforeEach(() => {
    app = buildApp();
  });

  afterEach(async () => {
    await app.close();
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
