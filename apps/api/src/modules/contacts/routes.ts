import { desc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'

import { campaigns, workflowEvents } from '@dolphin/db'
import { paginationSchema, workflowStatusSchema } from '@dolphin/shared'

import { getDb } from '../../lib/db.js'
import { validate } from '../../lib/validate.js'
import { requireAuth } from '../../middleware/auth.js'
import { requireAuthenticatedUser } from '../../services/auth.js'
import { contactService, deriveMatchSummary } from '../../services/contacts.js'
import type { AppVariables } from '../../types.js'

const listQuerySchema = paginationSchema.extend({
  status: workflowStatusSchema.optional(),
})

const addPersonSchema = z.object({
  personId: z.uuid(),
  relevanceScore: z.number().min(0).max(1).optional(),
  matchExplanation: z.string().max(2000).optional(),
  notes: z.string().max(2000).optional(),
})

const transitionSchema = z.object({
  to: workflowStatusSchema,
  reason: z.string().max(2000).optional(),
})

const updateContactSchema = z
  .object({
    notes: z.string().max(2000),
    relevanceScore: z.number().min(0).max(1),
    matchExplanation: z.string().max(2000).nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'at least one field is required' })

const transitionOrUpdateSchema = z.union([transitionSchema, updateContactSchema])

/** Campaign ↔ people relationship + workflow. */
export const contactsRoutes = new Hono<{ Variables: AppVariables }>()
  .use(requireAuth)

  /** People of a campaign with their workflow state, paginated. */
  .get('/campaigns/:campaignId/people', validate('query', listQuerySchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const { limit, offset, status } = c.req.valid('query')

    const result = await contactService.list(db, c.req.param('campaignId'), user.id, {
      status,
      limit,
      offset,
    })

    // Derive why each person matches — from stored data + campaign filters only.
    const [campaign] = await db
      .select({ filters: campaigns.filters })
      .from(campaigns)
      .where(eq(campaigns.id, c.req.param('campaignId')))
      .limit(1)

    return c.json({
      ...result,
      contacts: result.contacts.map(({ contact, person }) => ({
        contact,
        person,
        matchSummary: campaign
          ? deriveMatchSummary(person, campaign.filters)
          : { matched: [], reasons: [] },
      })),
    })
  })

  /** Add a person to the campaign (starts the workflow at `discovered`). */
  .post('/campaigns/:campaignId/people', validate('json', addPersonSchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const { personId, ...opts } = c.req.valid('json')

    const contact = await contactService.add(db, c.req.param('campaignId'), personId, user.id, opts)
    return c.json({ contact }, 201)
  })

  /**
   * Transition workflow state (validated against the shared state machine;
   * 409 on invalid moves) or update notes/relevance without changing state.
   */
  .patch(
    '/campaigns/:campaignId/people/:personId',
    validate('json', transitionOrUpdateSchema),
    async (c) => {
      const db = getDb()
      const user = requireAuthenticatedUser(c)
      const { campaignId, personId } = c.req.param()
      const body = c.req.valid('json')

      if ('to' in body) {
        const { contact, person } = await contactService.transition(
          db,
          campaignId,
          personId,
          user.id,
          body,
        )
        return c.json({ contact, person })
      }

      const contact = await contactService.update(db, campaignId, personId, user.id, body)
      return c.json({ contact })
    },
  )

  /** Remove a person from the campaign (relationship + events + messages cascade; audit retained). */
  .delete('/campaigns/:campaignId/people/:personId', async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const { campaignId, personId } = c.req.param()
    await contactService.remove(db, campaignId, personId, user.id)
    return c.body(null, 204)
  })

  /** Contact detail: person, workflow history (immutable events), match summary. */
  .get('/contacts/:id', async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const { contact, campaign, person } = await contactService.get(db, c.req.param('id'), user.id)

    const events = await db
      .select()
      .from(workflowEvents)
      .where(eq(workflowEvents.contactId, contact.id))
      .orderBy(desc(workflowEvents.createdAt))

    return c.json({
      contact,
      person,
      events,
      matchSummary: deriveMatchSummary(person, campaign.filters),
    })
  })
