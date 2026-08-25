import { sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { secureHeaders } from 'hono/secure-headers'

import { apiError, AppError } from '@dolphin/shared'

import { env } from './env.js'
import { getDb } from './lib/db.js'
import { onError } from './lib/errors.js'
import { rateLimit } from './middleware/rate-limit.js'
import { requestContext } from './middleware/request-context.js'
import { activitiesRoutes } from './modules/activities/routes.js'
import { analyticsRoutes } from './modules/analytics/routes.js'
import { campaignsRoutes } from './modules/campaigns/routes.js'
import { contactsRoutes } from './modules/contacts/routes.js'
import { integrationsRoutes } from './modules/integrations/routes.js'
import { jobsRoutes } from './modules/jobs/routes.js'
import { messagesRoutes } from './modules/messages/routes.js'
import { peopleRoutes } from './modules/people/routes.js'
import { usersRoutes } from './modules/users/routes.js'
import type { AppVariables } from './types.js'

export function createApp() {
  const app = new Hono<{ Variables: AppVariables }>()

  app.onError(onError)
  app.notFound((c) => c.json(apiError('NOT_FOUND', 'route not found'), 404))

  // Global middleware (order matters): headers → context → cors → rate limit
  app.use(secureHeaders())
  app.use(requestContext)
  app.use(
    cors({
      origin: env.CORS_ORIGINS.split(',').map((o) => o.trim()),
      allowHeaders: ['Content-Type', 'Authorization'],
      // Bearer tokens, no cookies — credentials stay off.
      credentials: false,
    }),
  )
  app.use(rateLimit({ limit: env.RATE_LIMIT_RPM, windowMs: 60_000 }))

  // Liveness: the process is alive (no dependencies).
  app.get('/health', (c) =>
    c.json({ status: 'ok', service: 'dolphin-api', timestamp: new Date().toISOString() }),
  )

  // Database health: verifies connectivity without exposing connection details.
  app.get('/health/db', async (c) => {
    try {
      await getDb().execute(sql`select 1`)
      return c.json({ status: 'ok', database: 'reachable' })
    } catch (error) {
      if (error instanceof AppError) throw error
      return c.json(apiError('DEPENDENCY_UNAVAILABLE', 'database unreachable'), 503)
    }
  })

  // Backward-compatible alias for /health/db.
  app.get('/health/ready', async (c) => {
    const res = await app.request('/health/db')
    return c.json(await res.json(), res.status as 200 | 503)
  })

  // Domain modules (all /v1 routes require authentication; routers use full paths)
  app.route('/v1', usersRoutes)
  app.route('/v1', campaignsRoutes)
  app.route('/v1', contactsRoutes)
  app.route('/v1', messagesRoutes)
  app.route('/v1', peopleRoutes)
  app.route('/v1', integrationsRoutes)
  app.route('/v1', jobsRoutes)
  app.route('/v1', activitiesRoutes)
  app.route('/v1', analyticsRoutes)

  return app
}
