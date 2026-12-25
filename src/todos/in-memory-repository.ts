import type { TodoPatch, TodoRepository } from './repository.js';
import type { Todo, TodoFilter } from './types.js';

function copy(todo: Todo): Todo {
  return { ...todo };
}

/**
 * Matching contract (HLD section 8): case-insensitive literal substring on
 * title using toLowerCase() on both sides. No regex, wildcards, or trimming here;
 * the service normalizes `q` before it reaches the repository.
 */
function matches(todo: Todo, filter: TodoFilter): boolean {
  if (filter.q !== undefined && !todo.title.toLowerCase().includes(filter.q.toLowerCase())) {
    return false;
  }
  if (filter.completed !== undefined && todo.completed !== filter.completed) {
    return false;
  }
  return true;
}

function definedFields(patch: TodoPatch): TodoPatch {
  const out: TodoPatch = {};
  if (patch.title !== undefined) out.title = patch.title;
  if (patch.completed !== undefined) out.completed = patch.completed;
  if (patch.updatedAt !== undefined) out.updatedAt = patch.updatedAt;
  return out;
}

/** Methods return promises so the interface matches a future durable store. */
export class InMemoryTodoRepository implements TodoRepository {
  // Map preserves insertion order, which is creation order.
  private readonly items = new Map<string, Todo>();

  list(filter: TodoFilter = {}): Promise<Todo[]> {
    return Promise.resolve([...this.items.values()].filter((t) => matches(t, filter)).map(copy));
  }

  findById(id: string): Promise<Todo | undefined> {
    const todo = this.items.get(id);
    return Promise.resolve(todo ? copy(todo) : undefined);
  }

  create(todo: Todo): Promise<Todo> {
    if (this.items.has(todo.id)) {
      return Promise.reject(new Error(`duplicate todo id ${todo.id}`));
    }
    this.items.set(todo.id, copy(todo));
    return Promise.resolve(copy(todo));
  }

  update(id: string, patch: TodoPatch): Promise<Todo | undefined> {
    const existing = this.items.get(id);
    if (!existing) return Promise.resolve(undefined);
    const updated: Todo = { ...existing, ...definedFields(patch) };
    this.items.set(id, updated);
    return Promise.resolve(copy(updated));
  }

  delete(id: string): Promise<boolean> {
    return Promise.resolve(this.items.delete(id));
  }

  clearAll(): Promise<void> {
    // Atomic under JS single-thread semantics (HLD 14.4 / D7).
    this.items.clear();
    return Promise.resolve();
  }
}
