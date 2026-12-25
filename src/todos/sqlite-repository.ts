import { DatabaseSync, type StatementSync, type SQLOutputValue } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { TodoPatch, TodoRepository } from './repository.js';
import type { Todo, TodoFilter } from './types.js';

/**
 * Durable `TodoRepository` backed by the Node.js built-in `node:sqlite` module
 * (HLD 13.2 / D2). It is a drop-in behind the `TodoRepository` seam: routes and
 * the service depend only on the interface, so nothing above the repository
 * changes when this store is swapped in as the run default (HLD 13.1 / D9).
 *
 * Creation order is the SQLite `rowid` (HLD 13.4): it auto-increments on insert,
 * so `ORDER BY rowid ASC` reproduces insertion order without a timestamp tie-break.
 * The HLD section 8 search contract is reproduced in SQL: a lowercased, escaped
 * `LIKE` for `q` (so `%`, `_`, `\` stay literal), an exact `completed = ?` AND, and
 * `ORDER BY rowid ASC` (HLD 13.6).
 */
export class SqliteTodoRepository implements TodoRepository {
  private readonly db: DatabaseSync;
  private readonly listStmt: StatementSync;
  private readonly listByQStmt: StatementSync;
  private readonly findByIdStmt: StatementSync;
  private readonly createStmt: StatementSync;
  private readonly updateStmt: StatementSync;
  private readonly deleteStmt: StatementSync;
  private readonly clearStmt: StatementSync;

  constructor(path: string) {
    // Create the parent directory (e.g. `./data/`) if it does not exist yet, so a
    // first run on a clean checkout works without pre-creating anything (HLD 13.5).
    // `:memory:` and temp-file test paths are handled without touching the repo.
    const dir = dirname(path);
    if (dir !== '' && dir !== '.') {
      mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(path);
    this.createTable();

    this.listStmt = this.db.prepare(
      `SELECT id, title, completed, created_at AS createdAt, updated_at AS updatedAt
       FROM todos`,
    );
    this.listByQStmt = this.db.prepare(
      `SELECT id, title, completed, created_at AS createdAt, updated_at AS updatedAt
       FROM todos
       WHERE lower(title) LIKE ? ESCAPE '\\'
       ORDER BY rowid ASC`,
    );
    this.findByIdStmt = this.db.prepare(
      `SELECT id, title, completed, created_at AS createdAt, updated_at AS updatedAt
       FROM todos WHERE id = ?`,
    );
    this.createStmt = this.db.prepare(
      `INSERT INTO todos (id, title, completed, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    this.updateStmt = this.db.prepare(
      `UPDATE todos
         SET title = ?, completed = ?, updated_at = ?
       WHERE id = ?`,
    );
    this.deleteStmt = this.db.prepare(`DELETE FROM todos WHERE id = ?`);
    this.clearStmt = this.db.prepare(`DELETE FROM todos`);
  }

  /** Idempotent schema creation (HLD 13.4): safe on every open, including tests. */
  private createTable(): void {
    this.db.exec(
      `CREATE TABLE IF NOT EXISTS todos (
         id         TEXT PRIMARY KEY,
         title      TEXT NOT NULL,
         completed  INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
         created_at TEXT NOT NULL,
         updated_at TEXT NOT NULL
       );`,
    );
  }

  list(filter: TodoFilter = {}): Promise<Todo[]> {
    // A `completed` filter is a bare equality clause with no binding; inject it as an
    // integer literal (0/1), not a user string, so it is injection-safe. The `q` filter
    // is bound, so it is handled separately. Each filter shape compiles its own query
    // so the literal `completed` value and the bound `q` never leak into SQL.
    if (filter.q === undefined && filter.completed === undefined) {
      return Promise.resolve(this.listStmt.all().map((row) => this.toTodo(row)));
    }
    if (filter.q !== undefined) {
      // HLD 13.6: escaped, lowercased LIKE so `%`, `_`, `\` match literally.
      const escaped = escapeLike(filter.q.toLowerCase());
      // Wrap the escaped query in `%...%` so a literal substring match works, while
      // `escapeLike` keeps each `%`, `_`, `\` literal via the ESCAPE character.
      const pattern = `%${escaped}%`;
      if (filter.completed === undefined) {
        return Promise.resolve(this.listByQStmt.all(pattern).map((row) => this.toTodo(row)));
      }
      const completedClause = `completed = ${String(filter.completed ? 1 : 0)}`;
      return Promise.resolve(
        this.db
          .prepare(
            `SELECT id, title, completed, created_at AS createdAt, updated_at AS updatedAt
             FROM todos
             WHERE lower(title) LIKE ? ESCAPE '\\' AND ${completedClause}
             ORDER BY rowid ASC`,
          )
          .all(pattern)
          .map((row) => this.toTodo(row)),
      );
    }
    // completed only.
    const completedClause = `completed = ${String(filter.completed ? 1 : 0)}`;
    return Promise.resolve(
      this.db
        .prepare(
          `SELECT id, title, completed, created_at AS createdAt, updated_at AS updatedAt
           FROM todos
           WHERE ${completedClause}
           ORDER BY rowid ASC`,
        )
        .all()
        .map((row) => this.toTodo(row)),
    );
  }

  findById(id: string): Promise<Todo | undefined> {
    const row = this.findByIdStmt.get(id);
    return Promise.resolve(row === undefined ? undefined : this.toTodo(row));
  }

  create(todo: Todo): Promise<Todo> {
    try {
      this.createStmt.run(
        todo.id,
        todo.title,
        todo.completed ? 1 : 0,
        todo.createdAt,
        todo.updatedAt,
      );
    } catch (err) {
      // A duplicate `id` is a PRIMARY KEY / UNIQUE violation; translate it to the
      // same rejection the in-memory store uses so the contract is identical
      // (HLD 13.4, APP1-S3 AC4).
      if (isConstraintError(err)) {
        return Promise.reject(new Error(`duplicate todo id ${todo.id}`));
      }
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
    return Promise.resolve({ ...todo });
  }

  update(id: string, patch: TodoPatch): Promise<Todo | undefined> {
    const existing = this.findByIdStmt.get(id);
    if (existing === undefined) return Promise.resolve(undefined);

    const title = patch.title !== undefined ? patch.title : (existing['title'] as string);
    const completed =
      patch.completed !== undefined ? (patch.completed ? 1 : 0) : (existing['completed'] as number);
    const updatedAt = patch.updatedAt ?? (existing['updated_at'] as string);

    this.updateStmt.run(title, completed, updatedAt, id);
    const updated = this.findByIdStmt.get(id);
    return Promise.resolve(updated === undefined ? undefined : this.toTodo(updated));
  }

  delete(id: string): Promise<boolean> {
    const result = this.deleteStmt.run(id);
    return Promise.resolve(Number(result.changes) > 0);
  }

  clearAll(): Promise<void> {
    // One transactional `DELETE FROM todos` (HLD 14.4 / D7): the store is never
    // half-cleared. node:sqlite is in autocommit, so the single statement is its
    // own atomic transaction.
    this.clearStmt.run();
    return Promise.resolve();
  }

  /** Close the underlying database (used by the server on shutdown and by tests). */
  close(): void {
    this.db.close();
  }

  /** Maps a fresh SQL row to a `Todo` with `completed` coerced to a boolean. */
  private toTodo(row: Record<string, SQLOutputValue>): Todo {
    return {
      id: row['id'] as string,
      title: row['title'] as string,
      completed: row['completed'] === 1,
      createdAt: row['createdAt'] as string,
      updatedAt: row['updatedAt'] as string,
    };
  }
}

/**
 * Escapes the LIKE metacharacters so `q` matches literally (HLD 13.6). With
 * `ESCAPE '\'` in the query, a literal backslash, `%`, or `_` must be preceded by
 * a backslash so it is not interpreted as a LIKE operator.
 */
function escapeLike(input: string): string {
  return input.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}

/** True when an error is a SQLite unique/primary-key constraint violation. */
function isConstraintError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return (
    /UNIQUE constraint failed/i.test(message) ||
    /PRIMARY KEY/i.test(message) ||
    /constraint/i.test(message)
  );
}
