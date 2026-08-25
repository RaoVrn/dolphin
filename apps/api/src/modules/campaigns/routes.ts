import { and, desc, eq } from 'drizzle-orm'
import { Hono } from 'hono'

import { campaigns } from '@dolphin/db'
import {
  AUDIT_ACTIONS,
  campaignStatusSchema,
  createCampaignSchema,
  notFound,
  paginationSchema,
  updateCampaignSchema,
} from '@dolphin/shared'

import { writeAudit } from '../../lib/audit.js'
import { getDb } from '../../lib/db.js'
import { getQueue } from '../../lib/queue.js'
import { validate } from '../../lib/validate.js'
import { requireAuth } from '../../middleware/auth.js'
import type { AppVariables } from '../../types.js'

const listQuerySchema = paginationSchema.extend({
  status: campaignStatusSchema.optional(),
})

export const campaignsRoutes = new Hono<{ Variables: AppVariables }>()
  .use(requireAuth)

  /** Create a campaign (status: draft). Activate it via PATCH status=active. */
  .post('/campaigns', validate('json', createCampaignSchema), async (c) => {
    const db = getDb()
    const userId = c.get('user').id
    const input = c.req.valid('json')

    const rows = await db
      .insert(campaigns)
      .values({ userId, name: input.name, description: input.description, filters: input.filters })
      .returning()
    const campaign = rows[0]!

    await writeAudit(db, c.get('logger'), {
      actorUserId: userId,
      action: AUDIT_ACTIONS.campaignCreated,
      entityType: 'campaign',
      entityId: campaign.id,
      campaignId: campaign.id,
      data: { name: campaign.name, filters: campaign.filters },
    })
    return c.json({ campaign }, 201)
  })

  .get('/campaigns', validate('query', listQuerySchema), async (c) => {
    const db = getDb()
    const userId = c.get('user').id
    const { limit, offset, status } = c.req.valid('query')

    const conditions = [eq(campaigns.userId, userId)]
    if (status) conditions.push(eq(campaigns.status, status))

    const rows = await db
      .select()
      .from(campaigns)
      .where(and(...conditions))
      .orderBy(desc(campaigns.createdAt))
      .limit(limit)
      .offset(offset)

    return c.json({ campaigns: rows, limit, offset })
  })

  .get('/campaigns/:id', async (c) => {
    const db = getDb()
    const campaign = await getOwnedCampaign(db, c.get('user').id, c.req.param('id'))
    return c.json({ campaign })
  })

  /**
   * Update name/description/filters/status. Activating a campaign
   * (status → active) enqueues a `campaign.process` job with an
   * idempotency key derived from the activation timestamp.
   */
  .patch('/campaigns/:id', validate('json', updateCampaignSchema), async (c) => {
    const db = getDb()
    const userId = c.get('user').id
    const campaignId = c.req.param('id')
    const input = c.req.valid('json')

    const existing = await getOwnedCampaign(db, userId, campaignId)
    const activating = input.status === 'active' && existing.status !== 'active'

    const rows = await db
      .update(campaigns)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.filters !== undefined ? { filters: input.filters } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(activating ? { activatedAt: new Date() } : {}),
        updatedAt: new Date(),
      })
      .where(eq(campaigns.id, campaignId))
      .returning()
    const campaign = rows[0]!

    if (input.status !== undefined && input.status !== existing.status) {
      await writeAudit(db, c.get('logger'), {
        actorUserId: userId,
        action: AUDIT_ACTIONS.campaignStatusChanged,
        entityType: 'campaign',
        entityId: campaignId,
        campaignId,
        data: { from: existing.status, to: input.status },
      })
    }

    let job: { id: string; created: boolean } | undefined
    if (activating) {
      job = await getQueue().enqueue({
        type: 'campaign.process',
        payload: { campaignId },
        idempotencyKey: `campaign.process:${campaignId}:${campaign.activatedAt!.getTime()}`,
      })
      c.get('logger').info('campaign processing enqueued', {
        campaignId,
        jobId: job.id,
        created: job.created,
      })
    }

    if (
      input.name !== undefined ||
      input.description !== undefined ||
      input.filters !== undefined
    ) {
      await writeAudit(db, c.get('logger'), {
        actorUserId: userId,
        action: AUDIT_ACTIONS.campaignUpdated,
        entityType: 'campaign',
        entityId: campaignId,
        campaignId,
        data: { fields: Object.keys(input) },
      })
    }

    return c.json({ campaign, job })
  })

async function getOwnedCampaign(db: ReturnType<typeof getDb>, userId: string, campaignId: string) {
  const rows = await db
    .select()
    .from(campaigns)
    .where(and(eq(campaigns.id, campaignId), eq(campaigns.userId, userId)))
    .limit(1)
  // 404 (not 403) for other users' campaigns — don't leak existence.
  if (!rows[0]) throw notFound('campaign not found')
  return rows[0]
}
