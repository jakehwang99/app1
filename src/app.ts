import Fastify, { type FastifyInstance } from 'fastify';
import { handleError, notFoundHandler } from './http-errors.js';
import { InMemoryTodoRepository } from './todos/in-memory-repository.js';
import type { TodoRepository } from './todos/repository.js';
import { TodoService } from './todos/service.js';
import { todoRoutes } from './todos/routes.js';

export type AppOptions = {
  logger?: boolean;
  repository?: TodoRepository;
  now?: () => Date;
  newId?: () => string;
};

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

  const service = new TodoService(options.repository ?? new InMemoryTodoRepository(), {
    ...(options.now ? { now: options.now } : {}),
    ...(options.newId ? { newId: options.newId } : {}),
  });
  void app.register(todoRoutes, { service });

  return app;
}
