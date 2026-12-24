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

  app.get(
    '/todos',
    {
      // HLD section 8: completed is matched exactly as the strings "true" /
      // "false", so disable type coercion for this query schema.
      schema: { query: listTodosQuerySchema },
      querystring: { coerceTypes: false },
    },
    async (request) => service.list(request.query as ListTodoInput),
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

  app.delete<{ Params: IdParams }>(
    '/todos/:id',
    { schema: { params: todoIdParamsSchema } },
    async (request, reply) => {
      await service.remove(request.params.id);
      return reply.status(204).send();
    },
  );
}
