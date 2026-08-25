import { and, desc, eq } from 'drizzle-orm'
import { Hono } from 'hono'

import { campaignContacts, campaigns, people, workflowEvents, type Database } from '@dolphin/db'
import {
  AUDIT_ACTIONS,
  canTransition,
  conflict,
  notFound,
  paginationSchema,
  transitionRequestSchema,
  workflowStatusSchema,
} from '@dolphin/shared'

import { writeAudit } from '../../lib/audit.js'
import { getDb } from '../../lib/db.js'
import { validate } from '../../lib/validate.js'
import { requireAuth } from '../../middleware/auth.js'
import type { AppVariables } from '../../types.js'

const listQuerySchema = paginationSchema.extend({
  status: workflowStatusSchema.optional(),
})

export const contactsRoutes = new Hono<{ Variables: AppVariables }>()
  .use(requireAuth)

  /** Contacts of a campaign (with person details), optionally filtered by workflow status. */
  .get('/campaigns/:campaignId/contacts', validate('query', listQuerySchema), async (c) => {
    const db = getDb()
    const userId = c.get('user').id
    const campaignId = c.req.param('campaignId')
    await assertCampaignOwnership(db, campaignId, userId)

    const { limit, offset, status } = c.req.valid('query')
    const conditions = [eq(campaignContacts.campaignId, campaignId)]
    if (status) conditions.push(eq(campaignContacts.status, status))

    const rows = await db
      .select({ contact: campaignContacts, person: people })
      .from(campaignContacts)
      .innerJoin(people, eq(people.id, campaignContacts.personId))
      .where(and(...conditions))
      .orderBy(desc(campaignContacts.lastActivityAt))
      .limit(limit)
      .offset(offset)

    return c.json({ contacts: rows, limit, offset })
  })

  /** Contact detail including the full workflow transition history. */
  .get('/contacts/:id', async (c) => {
    const db = getDb()
    const { contact } = await getOwnedContact(db, c.req.param('id'), c.get('user').id)

    const events = await db
      .select()
      .from(workflowEvents)
      .where(eq(workflowEvents.contactId, contact.id))
      .orderBy(desc(workflowEvents.createdAt))

    return c.json({ contact, events })
  })

  /**
   * Advance the workflow state. Validated against WORKFLOW_TRANSITIONS;
   * every change appends an immutable workflow_events row and an audit
   * entry, so the full history of a contact is reconstructable.
   */
  .post('/contacts/:id/transition', validate('json', transitionRequestSchema), async (c) => {
    const db = getDb()
    const userId = c.get('user').id
    const { contact } = await getOwnedContact(db, c.req.param('id'), userId)
    const { to, reason } = c.req.valid('json')

    if (!canTransition(contact.status, to)) {
      throw conflict(`cannot transition from "${contact.status}" to "${to}"`, {
        from: contact.status,
        to,
      })
    }

    const now = new Date()
    const updated = await db
      .update(campaignContacts)
      .set({ status: to, lastActivityAt: now, updatedAt: now })
      .where(eq(campaignContacts.id, contact.id))
      .returning()

    await db.insert(workflowEvents).values({
      contactId: contact.id,
      fromStatus: contact.status,
      toStatus: to,
      actorUserId: userId,
      reason,
    })

    await writeAudit(db, c.get('logger'), {
      actorUserId: userId,
      action: AUDIT_ACTIONS.contactTransitioned,
      entityType: 'campaign_contact',
      entityId: contact.id,
      campaignId: contact.campaignId,
      data: { from: contact.status, to, reason },
    })

    return c.json({ contact: updated[0] })
  })

async function assertCampaignOwnership(db: Database, campaignId: string, userId: string) {
  const rows = await db
    .select({ id: campaigns.id })
    .from(campaigns)
    .where(and(eq(campaigns.id, campaignId), eq(campaigns.userId, userId)))
    .limit(1)
  if (!rows[0]) throw notFound('campaign not found')
}

/** Fetch a contact and verify the caller owns its campaign (404 otherwise). */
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

export { getOwnedContact }
