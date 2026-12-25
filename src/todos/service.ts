import { randomUUID } from 'node:crypto';
import { notFoundError, validationError } from '../errors.js';
import type { TodoRepository } from './repository.js';
import type { CreateTodoInput, Todo, TodoFilter, UpdateTodoInput } from './types.js';

export const TITLE_MAX_LENGTH = 200;

export type ListTodoInput = {
  q?: string;
  completed?: 'true' | 'false';
};

export type TodoServiceOptions = {
  now?: () => Date;
  newId?: () => string;
};

/** Trims and validates a title: 1 to 200 characters after trimming (HLD section 9). */
export function normalizeTitle(raw: string): string {
  const title = raw.trim();
  if (title.length === 0) {
    throw validationError('title must not be empty', [
      { field: 'title', message: 'must not be empty or whitespace only' },
    ]);
  }
  // Count code points so an emoji or accented character counts as one character.
  if (Array.from(title).length > TITLE_MAX_LENGTH) {
    throw validationError(`title must be at most ${String(TITLE_MAX_LENGTH)} characters`, [
      { field: 'title', message: `must be at most ${String(TITLE_MAX_LENGTH)} characters` },
    ]);
  }
  return title;
}

/**
 * Normalizes the GET /todos query into a repository filter (HLD section 8).
 *
 * `completed` arrives from the query schema as a strict string (exactly `true` /
 * `false`); a boolean is also accepted so callers may pass a real boolean. It is
 * converted to a boolean here. `q` is trimmed before matching and must be 1 to 200
 * characters after trimming; empty or whitespace-only, and over-long, queries are
 * rejected. A repeated `q` (decoded by the query parser to an array) is rejected.
 * The service owns these rules; the repository receives an already-normalized
 * filter and only does the matching.
 */
export function normalizeQuery(
  input: ListTodoInput & { completed?: 'true' | 'false' | boolean },
): TodoFilter {
  const filter: TodoFilter = {};
  const completed = input.completed;
  if (completed !== undefined) {
    // The query schema passes a string, but callers may also pass a real boolean;
    // normalize both to a boolean filter value.
    filter.completed = typeof completed === 'boolean' ? completed : completed === 'true';
  }

  if (input.q === undefined) return filter;

  const q = input.q;
  if (typeof q !== 'string') {
    throw validationError('q must be a single string', [
      { field: 'q', message: 'must be provided once' },
    ]);
  }

  const trimmed = q.trim();
  if (trimmed.length === 0) {
    throw validationError('q must not be empty', [
      { field: 'q', message: 'must not be empty or whitespace only' },
    ]);
  }
  if (Array.from(trimmed).length > TITLE_MAX_LENGTH) {
    throw validationError(`q must be at most ${String(TITLE_MAX_LENGTH)} characters`, [
      { field: 'q', message: `must be at most ${String(TITLE_MAX_LENGTH)} characters` },
    ]);
  }
  filter.q = trimmed;

  return filter;
}

export class TodoService {
  private readonly repo: TodoRepository;
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(repo: TodoRepository, options: TodoServiceOptions = {}) {
    this.repo = repo;
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? randomUUID;
  }

  async create(input: CreateTodoInput): Promise<Todo> {
    const timestamp = this.now().toISOString();
    const todo: Todo = {
      id: this.newId(),
      title: normalizeTitle(input.title),
      completed: input.completed ?? false,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    return this.repo.create(todo);
  }

  list(input: ListTodoInput = {}): Promise<Todo[]> {
    return this.repo.list(normalizeQuery(input));
  }

  async get(id: string): Promise<Todo> {
    const todo = await this.repo.findById(id);
    if (!todo) throw notFoundError(`todo ${id} not found`);
    return todo;
  }

  async update(id: string, input: UpdateTodoInput): Promise<Todo> {
    if (input.title === undefined && input.completed === undefined) {
      throw validationError('at least one of title or completed is required', [
        { field: 'body', message: 'must include title or completed' },
      ]);
    }
    const existing = await this.repo.findById(id);
    if (!existing) throw notFoundError(`todo ${id} not found`);

    const patch: Partial<Pick<Todo, 'title' | 'completed' | 'updatedAt'>> = {
      updatedAt: this.nextUpdatedAt(existing.updatedAt),
    };
    if (input.title !== undefined) patch.title = normalizeTitle(input.title);
    if (input.completed !== undefined) patch.completed = input.completed;

    const updated = await this.repo.update(id, patch);
    if (!updated) throw notFoundError(`todo ${id} not found`);
    return updated;
  }

  async remove(id: string): Promise<void> {
    const deleted = await this.repo.delete(id);
    if (!deleted) throw notFoundError(`todo ${id} not found`);
  }

  /**
   * Wipe every stored item in one atomic operation (HLD 14.3 / D7). Delegates to
   * the repository; the service owns the call, routes never touch the repo.
   * Idempotent: clearing an already-empty store is a no-op.
   */
  clearAll(): Promise<void> {
    return this.repo.clearAll();
  }

  /** Current time, but never equal to or earlier than the previous updatedAt. */
  private nextUpdatedAt(previous: string): string {
    const now = this.now().getTime();
    const prev = Date.parse(previous);
    return new Date(now > prev ? now : prev + 1).toISOString();
  }
}
