import type { ErrorHandler } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

import { AppError, apiError, type Logger } from '@dolphin/shared'

/** Maps AppError → its status/code; anything else → generic 500 (and a structured error log). */
export const onError: ErrorHandler = (err, c) => {
  const logger = c.get('logger') as Logger | undefined
  if (err instanceof AppError) {
    return c.json(
      apiError(err.code, err.message, err.details),
      err.statusCode as ContentfulStatusCode,
    )
  }
  logger?.error('unhandled error', { error: err.message, stack: err.stack })
  return c.json(apiError('INTERNAL_ERROR', 'internal server error'), 500)
}
