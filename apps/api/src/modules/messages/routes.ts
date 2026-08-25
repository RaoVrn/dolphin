import { desc, eq } from 'drizzle-orm'
import { Hono } from 'hono'

import { messages } from '@dolphin/db'
import {
  AUDIT_ACTIONS,
  generateMessageSchema,
  notFound,
  updateMessageSchema,
} from '@dolphin/shared'

import { writeAudit } from '../../lib/audit.js'
import { getDb } from '../../lib/db.js'
import { getQueue } from '../../lib/queue.js'
import { validate } from '../../lib/validate.js'
import { requireAuth } from '../../middleware/auth.js'
import { rateLimit } from '../../middleware/rate-limit.js'
import type { AppVariables } from '../../types.js'
import { getOwnedContact } from '../contacts/routes.js'

/** Message generation is AI-expensive: tighter limit than the global one. */
const generateLimit = rateLimit({
  limit: 10,
  windowMs: 60_000,
  // requireAuth runs first (router-level), so user is always set here.
  keyFn: (c) => (c.get('user') as { id: string }).id,
})

export const messagesRoutes = new Hono<{ Variables: AppVariables }>()
  .use(requireAuth)

  /**
   * Enqueue AI message generation for a contact (202 Accepted).
   * Idempotent per contact+channel unless `regenerate` is set — retries of
   * the same request cannot create duplicate jobs.
   */
  .post(
    '/contacts/:id/messages/generate',
    generateLimit,
    validate('json', generateMessageSchema),
    async (c) => {
      const db = getDb()
      const userId = c.get('user').id
      const { contact } = await getOwnedContact(db, c.req.param('id'), userId)
      const { channel, regenerate } = c.req.valid('json')

      const job = await getQueue().enqueue({
        type: 'message.generate',
        payload: { contactId: contact.id, channel },
        idempotencyKey:
          `message.generate:${contact.id}:${channel}` +
          (regenerate ? `:${crypto.randomUUID()}` : ''),
      })

      await writeAudit(db, c.get('logger'), {
        actorUserId: userId,
        action: AUDIT_ACTIONS.messageGenerateRequested,
        entityType: 'campaign_contact',
        entityId: contact.id,
        campaignId: contact.campaignId,
        data: { channel, regenerate, jobId: job.id, deduplicated: !job.created },
      })

      return c.json({ job }, 202)
    },
  )

  .get('/contacts/:id/messages', async (c) => {
    const db = getDb()
    const { contact } = await getOwnedContact(db, c.req.param('id'), c.get('user').id)

    const rows = await db
      .select()
      .from(messages)
      .where(eq(messages.contactId, contact.id))
      .orderBy(desc(messages.createdAt))

    return c.json({ messages: rows })
  })

  /** Approve/reject or edit a generated message. */
  .patch('/messages/:id', validate('json', updateMessageSchema), async (c) => {
    const db = getDb()
    const userId = c.get('user').id
    const messageId = c.req.param('id')
    const input = c.req.valid('json')

    // Ownership: message → contact → campaign → user
    const rows = await db
      .select({ message: messages })
      .from(messages)
      .where(eq(messages.id, messageId))
      .limit(1)
    if (!rows[0]) throw notFound('message not found')
    const { contact } = await getOwnedContact(db, rows[0].message.contactId, userId)

    const updated = await db
      .update(messages)
      .set({
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.body !== undefined ? { body: input.body } : {}),
        updatedAt: new Date(),
      })
      .where(eq(messages.id, messageId))
      .returning()

    await writeAudit(db, c.get('logger'), {
      actorUserId: userId,
      action: AUDIT_ACTIONS.messageUpdated,
      entityType: 'message',
      entityId: messageId,
      campaignId: contact.campaignId,
      data: { fields: Object.keys(input) },
    })

    return c.json({ message: updated[0] })
  })
