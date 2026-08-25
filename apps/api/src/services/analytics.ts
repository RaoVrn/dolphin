import { and, count, eq, inArray, sql } from 'drizzle-orm'

import { auditLog, campaignContacts, campaigns, messages, type Database } from '@dolphin/db'
import { notFound, type WorkflowStatus } from '@dolphin/shared'

import { CONTACTED_STATUSES } from './contacts.js'

/** Analytics derive everything from canonical workflow/audit data — no secondary counters. */

export interface Overview {
  campaigns: Record<'draft' | 'active' | 'paused' | 'completed' | 'archived', number>
  peopleDiscovered: number
  contactsByStatus: Partial<Record<WorkflowStatus, number>>
  messagesByStatus: Record<string, number>
  /** replied / contacted (statuses that imply outreach started). */
  responseRate: number | null
  /** Audit activity over the last 30 days: [{ date: 'YYYY-MM-DD', count }]. */
  activityLast30Days: { date: string; count: number }[]
}

async function statusCounts(
  db: Database,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  table: any,
  where: ReturnType<typeof and> | undefined,
): Promise<Record<string, number>> {
  const rows = await db
    .select({ status: table.status, count: count(table.status) })
    .from(table)
    .where(where)
    .groupBy(table.status)
  return Object.fromEntries(rows.map((r) => [r.status, Number(r.count)]))
}

export const analyticsService = {
  async overview(db: Database, userId: string): Promise<Overview> {
    const campaignCounts = await statusCounts(db, campaigns, eq(campaigns.userId, userId))

    const contactsByStatusRows = await db
      .select({ status: campaignContacts.status, count: count(campaignContacts.status) })
      .from(campaignContacts)
      .innerJoin(campaigns, eq(campaigns.id, campaignContacts.campaignId))
      .where(eq(campaigns.userId, userId))
      .groupBy(campaignContacts.status)
    const contactsByStatus = Object.fromEntries(
      contactsByStatusRows.map((r) => [r.status, Number(r.count)]),
    )
    const peopleDiscovered = contactsByStatus.discovered ?? 0

    const messagesByStatusRows = await db
      .select({ status: messages.status, count: count(messages.status) })
      .from(messages)
      .innerJoin(campaignContacts, eq(campaignContacts.id, messages.contactId))
      .innerJoin(campaigns, eq(campaigns.id, campaignContacts.campaignId))
      .where(eq(campaigns.userId, userId))
      .groupBy(messages.status)
    const messagesByStatus = Object.fromEntries(
      messagesByStatusRows.map((r) => [r.status, Number(r.count)]),
    )

    const contacted = CONTACTED_STATUSES.reduce((sum, s) => sum + (contactsByStatus[s] ?? 0), 0)
    const replied = contactsByStatus.replied ?? 0

    const activity = await db
      .select({
        date: sql<string>`to_char(date_trunc('day', ${auditLog.createdAt}), 'YYYY-MM-DD')`,
        count: count(auditLog.id),
      })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.actorUserId, userId),
          sql`${auditLog.createdAt} >= now() - interval '30 days'`,
        ),
      )
      .groupBy(sql`date_trunc('day', ${auditLog.createdAt})`)
      .orderBy(sql`date_trunc('day', ${auditLog.createdAt})`)

    return {
      campaigns: {
        draft: campaignCounts.draft ?? 0,
        active: campaignCounts.active ?? 0,
        paused: campaignCounts.paused ?? 0,
        completed: campaignCounts.completed ?? 0,
        archived: campaignCounts.archived ?? 0,
      },
      peopleDiscovered,
      contactsByStatus,
      messagesByStatus,
      responseRate: contacted > 0 ? replied / contacted : null,
      activityLast30Days: activity.map((r) => ({ date: r.date, count: Number(r.count) })),
    }
  },

  async campaignStats(db: Database, campaignId: string, userId: string) {
    const owned = await db
      .select({ id: campaigns.id })
      .from(campaigns)
      .where(and(eq(campaigns.id, campaignId), eq(campaigns.userId, userId)))
      .limit(1)
    if (!owned[0]) throw notFound('campaign not found')

    const contactWhere = eq(campaignContacts.campaignId, campaignId)
    const contactsByStatus = await statusCounts(db, campaignContacts, contactWhere)
    const peopleDiscovered = contactsByStatus.discovered ?? 0

    const contactIds = (
      await db.select({ id: campaignContacts.id }).from(campaignContacts).where(contactWhere)
    ).map((r) => r.id)
    const messagesByStatus = await statusCounts(
      db,
      messages,
      inArray(
        messages.contactId,
        contactIds.length ? contactIds : ['00000000-0000-0000-0000-000000000000'],
      ),
    )

    const activityByType = await db
      .select({ action: auditLog.action, count: count(auditLog.id) })
      .from(auditLog)
      .where(eq(auditLog.campaignId, campaignId))
      .groupBy(auditLog.action)
      .orderBy(sql`count desc`)

    const contacted = CONTACTED_STATUSES.reduce((sum, s) => sum + (contactsByStatus[s] ?? 0), 0)
    const replied = contactsByStatus.replied ?? 0

    return {
      campaignId,
      peopleDiscovered,
      contactsByStatus,
      messagesByStatus,
      responseRate: contacted > 0 ? replied / contacted : null,
      activityByType: activityByType.map((r) => ({ action: r.action, count: Number(r.count) })),
    }
  },
}
