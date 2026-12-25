import type { Todo, TodoFilter } from './types.js';

export type TodoPatch = Partial<Pick<Todo, 'title' | 'completed' | 'updatedAt'>>;

/**
 * Storage seam for to-do items. Implementations own persistence; callers
 * (services) own business rules. List results are in creation order.
 */
export interface TodoRepository {
  list(filter?: TodoFilter): Promise<Todo[]>;
  findById(id: string): Promise<Todo | undefined>;
  create(todo: Todo): Promise<Todo>;
  update(id: string, patch: TodoPatch): Promise<Todo | undefined>;
  delete(id: string): Promise<boolean>;
  /**
   * Wipe every stored item in one atomic operation. Added by APP1-S3 (HLD 14.3):
   * additive to the seam so both the in-memory and SQLite stores implement it. The
   * HTTP "clear all" endpoint (APP1-S4) calls it through the service.
   */
  clearAll(): Promise<void>;
}
