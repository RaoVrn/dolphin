import { and, count, desc, eq, type SQL } from 'drizzle-orm'

import { campaignContacts, campaigns, people, workflowEvents, type Database } from '@dolphin/db'
import {
  AUDIT_ACTIONS,
  canTransition,
  conflict,
  notFound,
  workflowStatusSchema,
  type CampaignFilters,
  type WorkflowStatus,
} from '@dolphin/shared'

import { writeAudit } from '../lib/audit.js'

/** Workflow statuses that imply outreach has started (for analytics). */
export const CONTACTED_STATUSES: WorkflowStatus[] = [
  'contacted',
  'connection_requested',
  'connected',
  'replied',
  'follow_up_required',
]

/** Milestone timestamp set when entering each state. */
const MILESTONE_BY_STATUS: Partial<
  Record<WorkflowStatus, keyof typeof campaignContacts.$inferSelect>
> = {
  selected: 'selectedAt',
  contacted: 'contactedAt',
  connected: 'connectedAt',
  replied: 'repliedAt',
  completed: 'completedAt',
}

export interface ContactWithPerson {
  contact: typeof campaignContacts.$inferSelect
  person: typeof people.$inferSelect
}

async function getOwnedContact(db: Database, contactId: string, userId: string) {
  const rows = await db
    .select({ contact: campaignContacts, campaign: campaigns, person: people })
    .from(campaignContacts)
    .innerJoin(campaigns, eq(campaigns.id, campaignContacts.campaignId))
    .innerJoin(people, eq(people.id, campaignContacts.personId))
    .where(and(eq(campaignContacts.id, contactId), eq(campaigns.userId, userId)))
    .limit(1)
  if (!rows[0]) throw notFound('contact not found')
  return rows[0]
}

/** Contact of a campaign by (campaignId, personId) — verified ownership. */
async function getCampaignPerson(
  db: Database,
  campaignId: string,
  personId: string,
  userId: string,
) {
  const rows = await db
    .select({ contact: campaignContacts, campaign: campaigns, person: people })
    .from(campaignContacts)
    .innerJoin(campaigns, eq(campaigns.id, campaignContacts.campaignId))
    .innerJoin(people, eq(people.id, campaignContacts.personId))
    .where(
      and(
        eq(campaigns.id, campaignId),
        eq(campaignContacts.personId, personId),
        eq(campaigns.userId, userId),
      ),
    )
    .limit(1)
  if (!rows[0]) throw notFound('person is not part of this campaign')
  return rows[0]
}

export interface MatchSummary {
  /** Filter dimensions the person actually satisfies, from stored data only. */
  matched: string[]
  /** Human-readable reasons ("Software Engineer", "Samsung", "Python", "India"). */
  reasons: string[]
}

/**
 * Derive why a person matches a campaign — computed from stored person
 * fields and campaign filters only. Never fabricates explanations.
 */
export function deriveMatchSummary(
  person: typeof people.$inferSelect,
  filters: CampaignFilters,
): MatchSummary {
  const matched: string[] = []
  const reasons: string[] = []
  const has = (v: string | null | undefined) => v?.trim().length

  // Filter values are treated as case-insensitive substrings of the stored
  // fields (e.g. company filter "Samsung" matches "Samsung Research India").
  const matchesAny = (value: string | null | undefined, filters: string[]) =>
    has(value) && filters.some((f) => value!.toLowerCase().includes(f.toLowerCase()))

  if (filters.companies?.length && matchesAny(person.company, filters.companies)) {
    matched.push('companies')
    reasons.push(person.company!)
  }
  if (filters.titles?.length && matchesAny(person.title, filters.titles)) {
    matched.push('titles')
    reasons.push(person.title!)
  }
  if (filters.technologies?.length && person.technologies.length) {
    const techMatches = person.technologies.filter((t) =>
      filters.technologies!.some((f) => f.toLowerCase() === t.toLowerCase()),
    )
    if (techMatches.length > 0) {
      matched.push('technologies')
      reasons.push(...techMatches)
    }
  }
  if (filters.locations?.length && matchesAny(person.location, filters.locations)) {
    matched.push('locations')
    reasons.push(person.location!)
  }
  if (filters.keywords?.length) {
    const haystack = [person.headline, person.title, person.company, person.bio]
      .filter(has)
      .join(' ')
      .toLowerCase()
    const keywordMatches = filters.keywords.filter((k) => haystack.includes(k.toLowerCase()))
    if (keywordMatches.length > 0) {
      matched.push('keywords')
      reasons.push(...keywordMatches)
    }
  }
  return { matched, reasons }
}

export const contactService = {
  async list(
    db: Database,
    campaignId: string,
    userId: string,
    filters: { status?: WorkflowStatus; limit: number; offset: number },
  ) {
    const campaign = await db
      .select({ id: campaigns.id })
      .from(campaigns)
      .where(and(eq(campaigns.id, campaignId), eq(campaigns.userId, userId)))
      .limit(1)
    if (!campaign[0]) throw notFound('campaign not found')

    const conditions: SQL[] = [eq(campaignContacts.campaignId, campaignId)]
    if (filters.status) conditions.push(eq(campaignContacts.status, filters.status))
    const where = and(...conditions)

    const rows = await db
      .select({ contact: campaignContacts, person: people })
      .from(campaignContacts)
      .innerJoin(people, eq(people.id, campaignContacts.personId))
      .where(where)
      .orderBy(desc(campaignContacts.lastActivityAt))
      .limit(filters.limit)
      .offset(filters.offset)
    const totalRow = await db
      .select({ total: count(campaignContacts.id) })
      .from(campaignContacts)
      .where(where)

    return {
      contacts: rows,
      total: totalRow[0]?.total ?? 0,
      limit: filters.limit,
      offset: filters.offset,
    }
  },

  /** Add a person to a campaign — atomic with the initial workflow event. */
  async add(
    db: Database,
    campaignId: string,
    personId: string,
    userId: string,
    opts?: {
      relevanceScore?: number
      matchExplanation?: string
      notes?: string
    },
  ) {
    const campaign = await db
      .select({ id: campaigns.id })
      .from(campaigns)
      .where(and(eq(campaigns.id, campaignId), eq(campaigns.userId, userId)))
      .limit(1)
    if (!campaign[0]) throw notFound('campaign not found')

    const person = await db.select().from(people).where(eq(people.id, personId)).limit(1)
    if (!person[0]) throw notFound('person not found')

    const contact = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(campaignContacts)
        .values({
          campaignId,
          personId,
          status: 'discovered',
          relevanceScore: opts?.relevanceScore,
          matchExplanation: opts?.matchExplanation,
          notes: opts?.notes,
        })
        .onConflictDoNothing()
        .returning()
      if (inserted[0]) {
        await tx.insert(workflowEvents).values({
          contactId: inserted[0].id,
          fromStatus: null,
          toStatus: 'discovered',
          actorUserId: null,
        })
      }
      return inserted[0]
    })

    if (!contact) throw conflict('person is already part of this campaign')

    await writeAudit(db, {
      actorUserId: userId,
      action: AUDIT_ACTIONS.contactAdded,
      entityType: 'campaign_contact',
      entityId: contact.id,
      campaignId,
      personId,
      data: { relevanceScore: opts?.relevanceScore },
    })
    return contact
  },

  /**
   * Transition a contact's workflow state. Validated against the shared
   * transition map; contact update + milestone timestamp + immutable event
   * are atomic; audit is best-effort after.
   */
  async transition(
    db: Database,
    campaignId: string,
    personId: string,
    userId: string,
    input: { to: WorkflowStatus; reason?: string },
  ) {
    const { contact, campaign, person } = await getCampaignPerson(db, campaignId, personId, userId)

    if (!canTransition(contact.status, input.to)) {
      throw conflict(`cannot transition "${contact.status}" → "${input.to}"`, {
        from: contact.status,
        to: input.to,
      })
    }

    const milestone = MILESTONE_BY_STATUS[input.to]
    const now = new Date()
    const updated = await db.transaction(async (tx) => {
      const rows = await tx
        .update(campaignContacts)
        .set({
          status: input.to,
          lastActivityAt: now,
          ...(milestone ? { [milestone]: now } : {}),
          updatedAt: now,
        })
        .where(eq(campaignContacts.id, contact.id))
        .returning()
      await tx.insert(workflowEvents).values({
        contactId: contact.id,
        fromStatus: contact.status,
        toStatus: input.to,
        actorUserId: userId,
        reason: input.reason,
      })
      return rows[0]!
    })

    await writeAudit(db, {
      actorUserId: userId,
      action: AUDIT_ACTIONS.contactTransitioned,
      entityType: 'campaign_contact',
      entityId: contact.id,
      campaignId,
      personId,
      data: { from: contact.status, to: input.to, reason: input.reason },
    })
    return { contact: updated, campaign, person }
  },

  /** Update campaign-specific notes/relevance (not the workflow state). */
  async update(
    db: Database,
    campaignId: string,
    personId: string,
    userId: string,
    input: { notes?: string; relevanceScore?: number; matchExplanation?: string },
  ) {
    const { contact } = await getCampaignPerson(db, campaignId, personId, userId)
    const rows = await db
      .update(campaignContacts)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(campaignContacts.id, contact.id))
      .returning()
    return rows[0]!
  },

  /** Remove a person from a campaign (contact + events + messages cascade). */
  async remove(db: Database, campaignId: string, personId: string, userId: string) {
    const { contact, campaign } = await getCampaignPerson(db, campaignId, personId, userId)
    await db.delete(campaignContacts).where(eq(campaignContacts.id, contact.id))
    await writeAudit(db, {
      actorUserId: userId,
      action: AUDIT_ACTIONS.contactRemoved,
      entityType: 'campaign_contact',
      entityId: contact.id,
      campaignId,
      personId,
    })
    return { removed: contact.id, campaign }
  },

  async get(db: Database, contactId: string, userId: string) {
    return getOwnedContact(db, contactId, userId)
  },

  async getByPerson(db: Database, campaignId: string, personId: string, userId: string) {
    return getCampaignPerson(db, campaignId, personId, userId)
  },

  /** All contact ids of the user's campaigns (for message/contact scoping). */
  async idsOfUserCampaigns(db: Database, userId: string): Promise<string[]> {
    const rows = await db
      .select({ id: campaignContacts.id })
      .from(campaignContacts)
      .innerJoin(campaigns, eq(campaigns.id, campaignContacts.campaignId))
      .where(eq(campaigns.userId, userId))
    return rows.map((r) => r.id)
  },
}

export { workflowStatusSchema }
