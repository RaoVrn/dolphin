import { and, count, desc, eq, gte, inArray, lte, or, type SQL } from 'drizzle-orm'

import { auditLog, campaigns, type Database } from '@dolphin/db'
import { notFound } from '@dolphin/shared'

export interface ActivityFilters {
  /** Audit action name(s), e.g. 'contact.transitioned'. */
  actions?: string[]
  from?: Date
  to?: Date
  limit: number
  offset: number
}

export interface ActivityListResult {
  activities: (typeof auditLog.$inferSelect)[]
  total: number
  limit: number
  offset: number
}

async function query(
  db: Database,
  where: SQL | undefined,
  filters: ActivityFilters,
): Promise<ActivityListResult> {
  const rows = await db
    .select()
    .from(auditLog)
    .where(where)
    .orderBy(desc(auditLog.createdAt))
    .limit(filters.limit)
    .offset(filters.offset)
  const totalRow = await db
    .select({ total: count(auditLog.id) })
    .from(auditLog)
    .where(where)
  return {
    activities: rows,
    total: totalRow[0]?.total ?? 0,
    limit: filters.limit,
    offset: filters.offset,
  }
}

function withTimeAndAction(filters: ActivityFilters, conditions: SQL[]): SQL[] {
  if (filters.actions?.length) conditions.push(inArray(auditLog.action, filters.actions))
  if (filters.from) conditions.push(gte(auditLog.createdAt, filters.from))
  if (filters.to) conditions.push(lte(auditLog.createdAt, filters.to))
  return conditions
}

export const activityService = {
  /** The caller's own activity trail. */
  async listMine(db: Database, userId: string, filters: ActivityFilters) {
    return query(
      db,
      and(...withTimeAndAction(filters, [eq(auditLog.actorUserId, userId)])),
      filters,
    )
  },

  /** Activity tied to one of the caller's campaigns. */
  async listForCampaign(
    db: Database,
    campaignId: string,
    userId: string,
    filters: ActivityFilters,
  ) {
    const owned = await db
      .select({ id: campaigns.id })
      .from(campaigns)
      .where(and(eq(campaigns.id, campaignId), eq(campaigns.userId, userId)))
      .limit(1)
    if (!owned[0]) throw notFound('campaign not found')
    return query(
      db,
      and(...withTimeAndAction(filters, [eq(auditLog.campaignId, campaignId)])),
      filters,
    )
  },

  /** Activity for a person: actor is the caller, or the campaign is owned by the caller. */
  async listForPerson(db: Database, personId: string, userId: string, filters: ActivityFilters) {
    const ownedCampaigns = await db
      .select({ id: campaigns.id })
      .from(campaigns)
      .where(eq(campaigns.userId, userId))
    const where = and(
      eq(auditLog.personId, personId),
      or(
        eq(auditLog.actorUserId, userId),
        ownedCampaigns.length > 0
          ? inArray(
              auditLog.campaignId,
              ownedCampaigns.map((c) => c.id),
            )
          : undefined,
      ),
      ...withTimeAndAction(filters, []),
    )
    return query(db, where, filters)
  },
}
