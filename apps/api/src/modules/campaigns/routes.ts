import { Hono } from 'hono'
import { z } from 'zod'

import { createCampaignSchema, paginationSchema, updateCampaignSchema } from '@dolphin/shared'

import { getDb } from '../../lib/db.js'
import { getQueue } from '../../lib/queue.js'
import { validate } from '../../lib/validate.js'
import { requireAuth } from '../../middleware/auth.js'
import { campaignService } from '../../services/campaigns.js'
import { requireAuthenticatedUser } from '../../services/auth.js'
import type { AppVariables } from '../../types.js'

const listQuerySchema = paginationSchema.extend({
  status: z.enum(['draft', 'active', 'paused', 'completed', 'archived']).optional(),
  search: z.string().min(1).max(200).optional(),
  createdFrom: z.string().datetime().optional(),
  createdTo: z.string().datetime().optional(),
})

export const campaignsRoutes = new Hono<{ Variables: AppVariables }>()
  .use(requireAuth)

  .post('/campaigns', validate('json', createCampaignSchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const input = c.req.valid('json')

    const campaign = await campaignService.create(db, user.id, input)
    return c.json({ campaign }, 201)
  })

  .get('/campaigns', validate('query', listQuerySchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const { limit, offset, status, search, createdFrom, createdTo } = c.req.valid('query')

    const result = await campaignService.list(db, user.id, {
      status,
      search,
      createdFrom: createdFrom ? new Date(createdFrom) : undefined,
      createdTo: createdTo ? new Date(createdTo) : undefined,
      limit,
      offset,
    })
    return c.json(result)
  })

  .get('/campaigns/:id', async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const campaign = await campaignService.get(db, c.req.param('id'), user.id)
    return c.json({ campaign })
  })

  /**
   * PATCH updates editable fields (name/description/filters) and/or the
   * status. Status moves are validated by the lifecycle transition map
   * (409 on invalid transitions); activation enqueues campaign processing.
   */
  .patch('/campaigns/:id', validate('json', updateCampaignSchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const id = c.req.param('id')
    const input = c.req.valid('json')

    if (input.status) {
      const { campaign, job } = await campaignService.transitionStatus(
        db,
        getQueue(),
        id,
        user.id,
        input.status,
      )
      return c.json({ campaign, job })
    }

    const campaign = await campaignService.update(db, id, user.id, input)
    return c.json({ campaign })
  })

  /** Archive semantics: DELETE sets status `archived` (terminal), 204. */
  .delete('/campaigns/:id', async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    await campaignService.archive(db, c.req.param('id'), user.id)
    return c.body(null, 204)
  })
