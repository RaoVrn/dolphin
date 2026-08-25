import { Hono } from 'hono'
import { z } from 'zod'

import { paginationSchema } from '@dolphin/shared'

import { getDb } from '../../lib/db.js'
import { validate } from '../../lib/validate.js'
import { requireAuth } from '../../middleware/auth.js'
import { activityService } from '../../services/audit.js'
import { requireAuthenticatedUser } from '../../services/auth.js'
import type { AppVariables } from '../../types.js'

const listQuerySchema = paginationSchema.extend({
  action: z.string().min(1).max(100).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
})

/**
 * Append-only activity timeline. These endpoints are read-only — there is
 * no API to create or rewrite historical activity.
 */
export const activitiesRoutes = new Hono<{ Variables: AppVariables }>()
  .use(requireAuth)

  /** The caller's own activity. */
  .get('/activities', validate('query', listQuerySchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const { limit, offset, action, from, to } = c.req.valid('query')
    const result = await activityService.listMine(db, user.id, {
      actions: action ? [action] : undefined,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
      limit,
      offset,
    })
    return c.json(result)
  })

  /** Activity tied to one of the caller's campaigns. */
  .get('/campaigns/:id/activities', validate('query', listQuerySchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const { limit, offset, action, from, to } = c.req.valid('query')
    const result = await activityService.listForCampaign(db, c.req.param('id'), user.id, {
      actions: action ? [action] : undefined,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
      limit,
      offset,
    })
    return c.json(result)
  })

  /** Activity for a person (actions by the caller or in the caller's campaigns). */
  .get('/people/:id/activities', validate('query', listQuerySchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const { limit, offset, action, from, to } = c.req.valid('query')
    const result = await activityService.listForPerson(db, c.req.param('id'), user.id, {
      actions: action ? [action] : undefined,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
      limit,
      offset,
    })
    return c.json(result)
  })
