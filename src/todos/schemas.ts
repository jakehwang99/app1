/**
 * JSON Schemas for request validation (HLD section 9). Title length and
 * whitespace rules are enforced by the service so both paths share one rule.
 * Fastify's AJV runs with coerceTypes and removeAdditional disabled (see app.ts).
 */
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
