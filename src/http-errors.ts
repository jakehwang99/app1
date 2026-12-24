import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { AppError, ErrorCode, type ErrorDetail } from './errors.js';

export type ErrorBody = {
  error: {
    code: ErrorCode;
    message: string;
    details: ErrorDetail[];
  };
};

type ValidationItem = {
  instancePath?: string;
  message?: string;
  params?: Record<string, unknown>;
};

function fieldFromValidation(item: ValidationItem): string {
  const path = (item.instancePath ?? '').replace(/^\//, '').replace(/\//g, '.');
  if (path) return path;
  const missing = item.params?.['missingProperty'];
  return typeof missing === 'string' ? missing : '';
}

function detailsFromValidation(items: ValidationItem[]): ErrorDetail[] {
  return items.map((item) => ({
    field: fieldFromValidation(item),
    message: item.message ?? 'is invalid',
  }));
}

/** Converts any thrown error into the standard error body and HTTP status. */
export function toErrorResponse(error: unknown): { statusCode: number; body: ErrorBody } {
  if (error instanceof AppError) {
    return {
      statusCode: error.statusCode,
      body: {
        error: { code: error.code, message: error.message, details: error.details },
      },
    };
  }

  const fastifyError = error as Partial<FastifyError> & { validation?: ValidationItem[] };

  if (Array.isArray(fastifyError.validation)) {
    return {
      statusCode: 400,
      body: {
        error: {
          code: ErrorCode.VALIDATION_ERROR,
          message: fastifyError.message ?? 'Request validation failed',
          details: detailsFromValidation(fastifyError.validation),
        },
      },
    };
  }

  if (
    typeof fastifyError.statusCode === 'number' &&
    fastifyError.statusCode >= 400 &&
    fastifyError.statusCode < 500
  ) {
    const isBadRequest = fastifyError.statusCode === 400;
    return {
      statusCode: fastifyError.statusCode,
      body: {
        error: {
          code: fastifyError.statusCode === 404 ? ErrorCode.NOT_FOUND : ErrorCode.VALIDATION_ERROR,
          message:
            isBadRequest || fastifyError.statusCode === 404
              ? (fastifyError.message ?? 'Bad request')
              : (fastifyError.message ?? 'Request error'),
          details: [],
        },
      },
    };
  }

  return {
    statusCode: 500,
    body: {
      error: {
        code: ErrorCode.INTERNAL_ERROR,
        message: 'Internal server error',
        details: [],
      },
    },
  };
}

export function handleError(
  error: unknown,
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply {
  const { statusCode, body } = toErrorResponse(error);
  if (statusCode >= 500) {
    request.log.error({ err: error }, 'unhandled error');
  }
  return reply.status(statusCode).send(body);
}

export function notFoundHandler(request: FastifyRequest, reply: FastifyReply): FastifyReply {
  return reply.status(404).send({
    error: {
      code: ErrorCode.NOT_FOUND,
      message: `Route ${request.method} ${request.url} not found`,
      details: [],
    },
  } satisfies ErrorBody);
}
