import Fastify, { type FastifyInstance } from 'fastify';
import { handleError, notFoundHandler } from './http-errors.js';

export type AppOptions = {
  logger?: boolean;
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

  return app;
}
