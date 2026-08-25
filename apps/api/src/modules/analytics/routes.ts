import { Hono } from 'hono'

import { getDb } from '../../lib/db.js'
import { requireAuth } from '../../middleware/auth.js'
import { analyticsService } from '../../services/analytics.js'
import { requireAuthenticatedUser } from '../../services/auth.js'
import type { AppVariables } from '../../types.js'

export const analyticsRoutes = new Hono<{ Variables: AppVariables }>()
  .use(requireAuth)

  /** Dashboard overview metrics — derived from canonical workflow/audit data. */
  .get('/analytics/overview', async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const overview = await analyticsService.overview(db, user.id)
    return c.json(overview)
  })

  /** Metrics for one of the caller's campaigns. */
  .get('/analytics/campaigns/:id', async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const stats = await analyticsService.campaignStats(db, c.req.param('id'), user.id)
    return c.json(stats)
  })
