import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import type { TodoService, ListTodoInput } from './service.js';
import type { CreateTodoInput, UpdateTodoInput } from './types.js';
import {
  createTodoBodySchema,
  listTodosQuerySchema,
  todoIdParamsSchema,
  updateTodoBodySchema,
} from './schemas.js';

export type TodoRoutesOptions = {
  service: TodoService;
};

type IdParams = { id: string };

/** Routes only map HTTP to service calls; they never touch the repository. */
export const todoRoutes: FastifyPluginAsync<TodoRoutesOptions> = (app, { service }) => {
  registerTodoRoutes(app, service);
  return Promise.resolve();
};

function registerTodoRoutes(app: FastifyInstance, service: TodoService): void {
  app.post<{ Body: CreateTodoInput }>(
    '/todos',
    { schema: { body: createTodoBodySchema } },
    async (request, reply) => {
      const todo = await service.create(request.body);
      return reply.status(201).send(todo);
    },
  );

  app.get<{ Querystring: ListTodoInput }>(
    '/todos',
    {
      // HLD section 8: completed is matched exactly as the strings "true" /
      // "false", so disable type coercion for this query schema. Fastify compiles
      // the query schema from the `querystring` key and applies it to request.query;
      // the Fastify schema type omits that key, so the options object is cast
      // explicitly (behavior is unchanged - query validation still runs).
      schema: { querystring: listTodosQuerySchema },
      querystring: { coerceTypes: false },
    } as unknown as Parameters<FastifyInstance['get']>[1],
    async (request) => service.list(request.query),
  );

  app.get<{ Params: IdParams }>(
    '/todos/:id',
    { schema: { params: todoIdParamsSchema } },
    async (request) => service.get(request.params.id),
  );

  app.patch<{ Params: IdParams; Body: UpdateTodoInput }>(
    '/todos/:id',
    { schema: { params: todoIdParamsSchema, body: updateTodoBodySchema } },
    async (request) => service.update(request.params.id, request.body),
  );

  // APP1-S4 (HLD 14 / D4-D7): DELETE /todos wipes every item in one call and
  // always returns 204 No Content (idempotent, no body). The route calls the
  // service; it never touches the repository (HLD 14.3 / layering).
  app.delete('/todos', async (_request, reply) => {
    await service.clearAll();
    return reply.status(204).send();
  });

  app.delete<{ Params: IdParams }>(
    '/todos/:id',
    { schema: { params: todoIdParamsSchema } },
    async (request, reply) => {
      await service.remove(request.params.id);
      return reply.status(204).send();
    },
  );
}
