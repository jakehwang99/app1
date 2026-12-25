import Fastify, { type FastifyInstance } from 'fastify';
import { handleError, notFoundHandler } from './http-errors.js';
import { SqliteTodoRepository } from './todos/sqlite-repository.js';
import type { TodoRepository } from './todos/repository.js';
import { TodoService } from './todos/service.js';
import { todoRoutes } from './todos/routes.js';

export type AppOptions = {
  logger?: boolean;
  repository?: TodoRepository;
  now?: () => Date;
  newId?: () => string;
};

/** Default durable store location (HLD 13.5 / D3); override via `TODO_DB_PATH`. */
const DEFAULT_DB_PATH = './data/todos.db';

export function buildApp(options: AppOptions = {}): FastifyInstance {
  const app = Fastify({
    logger: options.logger ?? false,
    ajv: {
      // HLD section 9: no type coercion in bodies, and unknown fields are rejected, not stripped.
      customOptions: { coerceTypes: false, removeAdditional: false },
    },
  });

  app.setErrorHandler(handleError);
  app.setNotFoundHandler(notFoundHandler);

  // Run default is the durable SQLite store (HLD 13.1 / D9); the in-memory repo
  // remains the test default - tests inject `options.repository`.
  const repository =
    options.repository ?? new SqliteTodoRepository(process.env['TODO_DB_PATH'] ?? DEFAULT_DB_PATH);

  const service = new TodoService(repository, {
    ...(options.now ? { now: options.now } : {}),
    ...(options.newId ? { newId: options.newId } : {}),
  });
  void app.register(todoRoutes, { service });

  return app;
}
