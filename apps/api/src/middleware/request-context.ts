import { createMiddleware } from 'hono/factory'

import { logger } from '../lib/logger.js'
import type { AppVariables } from '../types.js'

/**
 * Assigns a request id, binds a child logger, and emits one structured
 * log line per request (with status + duration). Never logs bodies.
 */
export const requestContext = createMiddleware<{ Variables: AppVariables }>(async (c, next) => {
  const requestId = crypto.randomUUID()
  const log = logger.child({
    requestId,
    method: c.req.method,
    path: c.req.path,
  })
  c.set('requestId', requestId)
  c.set('logger', log)
  c.header('x-request-id', requestId)

  const start = performance.now()
  try {
    await next()
    log.info('request completed', {
      status: c.res.status,
      durationMs: Math.round(performance.now() - start),
    })
  } catch (error) {
    log.error('request failed', {
      durationMs: Math.round(performance.now() - start),
      error: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
})
