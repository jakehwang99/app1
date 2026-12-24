import { beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../src/errors.js';
import { InMemoryTodoRepository } from '../../src/todos/in-memory-repository.js';
import { TodoService, normalizeTitle } from '../../src/todos/service.js';

describe('normalizeTitle', () => {
  it('trims surrounding whitespace', () => {
    expect(normalizeTitle('  buy milk  ')).toBe('buy milk');
  });

  it('rejects empty and whitespace-only titles with VALIDATION_ERROR', () => {
    for (const raw of ['', '   ', '\t\n']) {
      expect(() => normalizeTitle(raw)).toThrow(AppError);
      try {
        normalizeTitle(raw);
      } catch (err) {
        expect((err as AppError).code).toBe('VALIDATION_ERROR');
        expect((err as AppError).statusCode).toBe(400);
      }
    }
  });

  it('accepts exactly 200 characters and rejects 201', () => {
    expect(normalizeTitle('a'.repeat(200))).toHaveLength(200);
    expect(() => normalizeTitle('a'.repeat(201))).toThrow(AppError);
  });

  it('counts the length after trimming', () => {
    expect(normalizeTitle(`  ${'a'.repeat(200)}  `)).toHaveLength(200);
  });

  it('counts code points, not UTF-16 units', () => {
    expect(normalizeTitle('😀'.repeat(200))).toHaveLength(400);
    expect(() => normalizeTitle('😀'.repeat(201))).toThrow(AppError);
  });
});

describe('TodoService', () => {
  let repo: InMemoryTodoRepository;
  let clock: number;
  let nextId: number;
  let service: TodoService;

  beforeEach(() => {
    repo = new InMemoryTodoRepository();
    clock = Date.parse('2026-01-01T00:00:00.000Z');
    nextId = 0;
    service = new TodoService(repo, {
      now: () => new Date(clock),
      newId: () => `id-${String(++nextId)}`,
    });
  });

  it('creates an open item by default with equal timestamps', async () => {
    const todo = await service.create({ title: '  buy milk ' });
    expect(todo).toEqual({
      id: 'id-1',
      title: 'buy milk',
      completed: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
  });

  it('creates a completed item when completed is true', async () => {
    const todo = await service.create({ title: 'x', completed: true });
    expect(todo.completed).toBe(true);
  });

  it('rejects an invalid title on create without storing anything', async () => {
    await expect(service.create({ title: '  ' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    expect(await service.list()).toEqual([]);
  });

  it('gets an item by id and throws NOT_FOUND for unknown ids', async () => {
    const created = await service.create({ title: 'a' });
    expect(await service.get(created.id)).toEqual(created);
    await expect(service.get('missing')).rejects.toMatchObject({
      code: 'NOT_FOUND',
      statusCode: 404,
    });
  });

  it('updates title and completed, changing updatedAt but not createdAt', async () => {
    const created = await service.create({ title: 'a' });
    clock += 5000;
    const updated = await service.update(created.id, { title: ' b ', completed: true });
    expect(updated.title).toBe('b');
    expect(updated.completed).toBe(true);
    expect(updated.createdAt).toBe(created.createdAt);
    expect(updated.updatedAt).toBe('2026-01-01T00:00:05.000Z');
  });

  it('keeps updatedAt strictly increasing when the clock does not move', async () => {
    const created = await service.create({ title: 'a' });
    const first = await service.update(created.id, { completed: true });
    const second = await service.update(created.id, { completed: false });
    expect(first.updatedAt > created.updatedAt).toBe(true);
    expect(second.updatedAt > first.updatedAt).toBe(true);
  });

  it('rejects an update with no recognized fields', async () => {
    const created = await service.create({ title: 'a' });
    await expect(service.update(created.id, {})).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      statusCode: 400,
    });
  });

  it('returns NOT_FOUND when updating an unknown id', async () => {
    await expect(service.update('missing', { title: 'x' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('validates title on update using the same rules as create', async () => {
    const created = await service.create({ title: 'a' });
    await expect(service.update(created.id, { title: '   ' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(service.update(created.id, { title: 'a'.repeat(201) })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('removes an item and throws NOT_FOUND when deleting again', async () => {
    const created = await service.create({ title: 'a' });
    await service.remove(created.id);
    await expect(service.get(created.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(service.remove(created.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('lists items in creation order', async () => {
    await service.create({ title: 'one' });
    await service.create({ title: 'two' });
    expect((await service.list()).map((t) => t.title)).toEqual(['one', 'two']);
  });
});
