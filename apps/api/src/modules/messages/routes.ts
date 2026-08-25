import { Hono } from 'hono'
import { z } from 'zod'

import {
  createMessageSchema,
  generateMessageSchema,
  messageStatusSchema,
  paginationSchema,
  updateMessageSchema,
} from '@dolphin/shared'

import { getDb } from '../../lib/db.js'
import { validate } from '../../lib/validate.js'
import { requireAuth } from '../../middleware/auth.js'
import { rateLimit } from '../../middleware/rate-limit.js'
import { requireAuthenticatedUser } from '../../services/auth.js'
import { messageService } from '../../services/messages.js'
import type { AppVariables } from '../../types.js'

const listQuerySchema = paginationSchema.extend({
  contactId: z.uuid().optional(),
  status: messageStatusSchema.optional(),
})

/** AI generation is expensive: tighter limit than the global one. */
const generateLimit = rateLimit({
  limit: 10,
  windowMs: 60_000,
  // requireAuth runs first (router-level), so user is always set here.
  keyFn: (c) => (c.get('user') as { id: string }).id,
})

export const messagesRoutes = new Hono<{ Variables: AppVariables }>()
  .use(requireAuth)

  /** List the caller's messages (scoped via their campaigns' contacts). */
  .get('/messages', validate('query', listQuerySchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const { limit, offset, contactId, status } = c.req.valid('query')
    const result = await messageService.list(db, user.id, { contactId, status, limit, offset })
    return c.json(result)
  })

  .get('/messages/:id', async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const message = await messageService.get(db, c.req.param('id'), user.id)
    return c.json({ message })
  })

  /** Manually written message — always a draft until the owner marks it ready. */
  .post('/messages', validate('json', createMessageSchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const message = await messageService.create(db, user.id, c.req.valid('json'))
    return c.json({ message }, 201)
  })

  /**
   * Move a draft → ready | discarded and/or edit the body. Generation never
   * marks a message sent; only a permitted external action will.
   */
  .patch('/messages/:id', validate('json', updateMessageSchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const message = await messageService.update(db, c.req.param('id'), user.id, c.req.valid('json'))
    return c.json({ message })
  })

  /** Hard delete (audited). Soft discard: PATCH {status: 'discarded'}. */
  .delete('/messages/:id', async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    await messageService.remove(db, c.req.param('id'), user.id)
    return c.body(null, 204)
  })

  /**
   * Generate an AI-drafted message through the provider abstraction (stub
   * by default). Persisted as a draft and returned synchronously. The
   * background `message.generate` job remains available for batch use.
   */
  .post('/messages/generate', generateLimit, validate('json', generateMessageSchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const message = await messageService.generate(db, user.id, c.req.valid('json'))
    return c.json({ message }, 201)
  })
