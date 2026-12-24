import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';

describe('buildApp', () => {
  it('returns a Fastify instance', async () => {
    const app = buildApp();
    expect(typeof app.inject).toBe('function');
    await app.close();
  });
});
