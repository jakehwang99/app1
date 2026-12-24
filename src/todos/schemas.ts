/**
 * JSON Schemas for request validation (HLD sections 8 and 9). Title length and
 * whitespace rules are enforced by the service so both paths share one rule.
 * Fastify's AJV runs with coerceTypes and removeAdditional disabled (see app.ts).
 */

/**
 * GET /todos query (HLD section 8).
 *
 * `coerceTypes` is disabled for this route (see routes.ts) so `completed` stays a
 * raw string and the enum accepts only the literal `true` / `false`; anything
 * else (`TRUE`, `1`, `yes`, the empty string) fails with 400. A repeated
 * `completed` (e.g. `completed=true&completed=false`) decodes to an array, which
 * the string enum rejects, so repeated params are 400 as well.
 *
 * `q` is a plain string here: trimming, the 1-to-200 length rule, and the
 * repeated-`q` check are done in the service (see `normalizeQuery`) so the rules
 * live with the matching logic. Unknown params are ignored because
 * `additionalProperties` is not set and the parser keeps them in the query.
 */
export const listTodosQuerySchema = {
  type: 'object',
  properties: {
    q: { type: 'string' },
    completed: { type: 'string', enum: ['true', 'false'] },
  },
} as const;

export const todoIdParamsSchema = {
  type: 'object',
  required: ['id'],
  properties: {
    id: { type: 'string' },
  },
} as const;

export const createTodoBodySchema = {
  type: 'object',
  required: ['title'],
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    completed: { type: 'boolean' },
  },
} as const;

export const updateTodoBodySchema = {
  type: 'object',
  minProperties: 1,
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    completed: { type: 'boolean' },
  },
} as const;
