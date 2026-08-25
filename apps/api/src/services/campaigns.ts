import { and, count, desc, eq, gte, ilike, lte, type SQL } from 'drizzle-orm'

import { campaigns, type Database } from '@dolphin/db'
import {
  AUDIT_ACTIONS,
  canTransitionCampaign,
  conflict,
  notFound,
  type CampaignStatus,
} from '@dolphin/shared'

import { writeAudit } from '../lib/audit.js'
import type { JobQueue } from '@dolphin/jobs'

export interface CampaignListFilters {
  status?: CampaignStatus
  /** Case-insensitive name search. */
  search?: string
  createdFrom?: Date
  createdTo?: Date
  limit: number
  offset: number
}

export interface CampaignListResult {
  campaigns: (typeof campaigns.$inferSelect)[]
  total: number
  limit: number
  offset: number
}

async function getOwnedCampaign(db: Database, campaignId: string, userId: string) {
  const rows = await db
    .select()
    .from(campaigns)
    .where(and(eq(campaigns.id, campaignId), eq(campaigns.userId, userId)))
    .limit(1)
  if (!rows[0]) throw notFound('campaign not found')
  return rows[0]
}

export const campaignService = {
  async create(
    db: Database,
    userId: string,
    input: { name: string; description?: string; filters: unknown },
  ) {
    const rows = await db
      .insert(campaigns)
      .values({
        userId,
        name: input.name,
        description: input.description,
        filters: input.filters as never,
      })
      .returning()
    const campaign = rows[0]!

    await writeAudit(db, {
      actorUserId: userId,
      action: AUDIT_ACTIONS.campaignCreated,
      entityType: 'campaign',
      entityId: campaign.id,
      campaignId: campaign.id,
      data: { name: campaign.name, filters: campaign.filters },
    })
    return campaign
  },

  async list(
    db: Database,
    userId: string,
    filters: CampaignListFilters,
  ): Promise<CampaignListResult> {
    const conditions: SQL[] = [eq(campaigns.userId, userId)]
    if (filters.status) conditions.push(eq(campaigns.status, filters.status))
    if (filters.search) conditions.push(ilike(campaigns.name, `%${filters.search}%`))
    if (filters.createdFrom) conditions.push(gte(campaigns.createdAt, filters.createdFrom))
    if (filters.createdTo) conditions.push(lte(campaigns.createdAt, filters.createdTo))

    const where = and(...conditions)
    const rows = await db
      .select()
      .from(campaigns)
      .where(where)
      .orderBy(desc(campaigns.createdAt))
      .limit(filters.limit)
      .offset(filters.offset)
    const totalRow = await db
      .select({ total: count(campaigns.id) })
      .from(campaigns)
      .where(where)

    return {
      campaigns: rows,
      total: totalRow[0]?.total ?? 0,
      limit: filters.limit,
      offset: filters.offset,
    }
  },

  async get(db: Database, campaignId: string, userId: string) {
    return getOwnedCampaign(db, campaignId, userId)
  },

  async update(
    db: Database,
    campaignId: string,
    userId: string,
    input: { name?: string; description?: string | null; filters?: unknown },
  ) {
    const rows = await db
      .update(campaigns)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.filters !== undefined ? { filters: input.filters as never } : {}),
        updatedAt: new Date(),
      })
      .where(eq(campaigns.id, campaignId))
      .returning()

    await writeAudit(db, {
      actorUserId: userId,
      action: AUDIT_ACTIONS.campaignUpdated,
      entityType: 'campaign',
      entityId: campaignId,
      campaignId,
      data: { fields: Object.keys(input) },
    })
    return rows[0]!
  },

  /**
   * Lifecycle transition with an explicit transition map (shared):
   * draft→active/archived, active→paused/completed/archived,
   * paused→active/completed/archived, completed→archived. 409 otherwise.
   * Activating enqueues a `campaign.process` job (idempotency key derived
   * from the activation timestamp).
   */
  async transitionStatus(
    db: Database,
    queue: JobQueue,
    campaignId: string,
    userId: string,
    to: CampaignStatus,
  ) {
    const existing = await getOwnedCampaign(db, campaignId, userId)
    if (!canTransitionCampaign(existing.status, to)) {
      throw conflict(`invalid campaign transition "${existing.status}" → "${to}"`, {
        from: existing.status,
        to,
      })
    }

    const activating = to === 'active' && existing.status !== 'active'
    const rows = await db
      .update(campaigns)
      .set({
        status: to,
        ...(activating ? { activatedAt: new Date() } : {}),
        updatedAt: new Date(),
      })
      .where(eq(campaigns.id, campaignId))
      .returning()
    const campaign = rows[0]!

    await writeAudit(db, {
      actorUserId: userId,
      action: AUDIT_ACTIONS.campaignStatusChanged,
      entityType: 'campaign',
      entityId: campaignId,
      campaignId,
      data: { from: existing.status, to },
    })

    let job: { id: string; created: boolean } | undefined
    if (activating) {
      job = await queue.enqueue({
        type: 'campaign.process',
        payload: { campaignId },
        idempotencyKey: `campaign.process:${campaignId}:${campaign.activatedAt!.getTime()}`,
        userId,
      })
    }
    return { campaign, job }
  },

  /** Archive semantics: DELETE /campaigns/:id sets status `archived` (terminal). */
  async archive(db: Database, campaignId: string, userId: string) {
    const existing = await getOwnedCampaign(db, campaignId, userId)
    if (existing.status === 'archived') throw conflict('campaign is already archived')
    if (!canTransitionCampaign(existing.status, 'archived')) {
      throw conflict(`cannot archive a campaign in state "${existing.status}"`)
    }
    const rows = await db
      .update(campaigns)
      .set({ status: 'archived', updatedAt: new Date() })
      .where(eq(campaigns.id, campaignId))
      .returning()

    await writeAudit(db, {
      actorUserId: userId,
      action: AUDIT_ACTIONS.campaignStatusChanged,
      entityType: 'campaign',
      entityId: campaignId,
      campaignId,
      data: { from: existing.status, to: 'archived', via: 'delete' },
    })
    return rows[0]!
  },
}
