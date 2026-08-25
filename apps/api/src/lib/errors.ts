import type { ErrorHandler } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

import { AppError, apiError, type Logger } from '@dolphin/shared'

/**
 * Error thrown by service layers when an external provider (AI, data
 * source) fails. Mapped to 502 by the error handler.
 */
export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message)
    this.name = 'ProviderError'
  }
}

interface PgErrorLike {
  code?: string
  message?: string
}

function isPgError(err: unknown): err is PgErrorLike {
  return typeof err === 'object' && err !== null && 'code' in err
}

/**
 * Classify unexpected database/provider errors into safe HTTP responses.
 * Internal details are logged; responses stay generic.
 */
function classify(
  err: unknown,
): { status: ContentfulStatusCode; code: string; message: string } | null {
  if (isPgError(err)) {
    switch (err.code) {
      case '23505':
        return { status: 409, code: 'CONFLICT', message: 'resource already exists' }
      case '23503':
        return { status: 409, code: 'CONFLICT', message: 'referenced resource does not exist' }
      case '23502':
        return { status: 400, code: 'BAD_REQUEST', message: 'missing required value' }
      case '22P02':
        return { status: 400, code: 'BAD_REQUEST', message: 'invalid value' }
      case '57P03':
      case '08P01':
      case '08006':
        return { status: 503, code: 'DEPENDENCY_UNAVAILABLE', message: 'database is unavailable' }
    }
  }
  return null
}

/** Maps AppError/ProviderError → their status; DB errors → 4xx/503; anything else → 500. */
export const onError: ErrorHandler = (err, c) => {
  const logger = c.get('logger') as Logger | undefined

  if (err instanceof AppError) {
    return c.json(
      apiError(err.code, err.message, err.details),
      err.statusCode as ContentfulStatusCode,
    )
  }
  if (err instanceof ProviderError) {
    logger?.error('provider error', { error: err.message, stack: err.stack, cause: err.cause })
    return c.json(apiError('PROVIDER_ERROR', 'upstream provider failed'), 502)
  }

  const classified = classify(err)
  if (classified) {
    logger?.warn('classified db error', {
      error: err instanceof Error ? err.message : String(err),
      status: classified.status,
    })
    return c.json(apiError(classified.code, classified.message), classified.status)
  }

  logger?.error('unhandled error', {
    error: err instanceof Error ? err.message : String(err),
    stack: (err as Error).stack,
  })
  return c.json(apiError('INTERNAL_ERROR', 'internal server error'), 500)
}
