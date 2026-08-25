import { and, desc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'

import { auditLog } from '@dolphin/db'
import { paginationSchema } from '@dolphin/shared'

import { getDb } from '../../lib/db.js'
import { validate } from '../../lib/validate.js'
import { requireAuth } from '../../middleware/auth.js'
import type { AppVariables } from '../../types.js'

const listQuerySchema = paginationSchema.extend({
  entityType: z.string().min(1).max(100).optional(),
  entityId: z.uuid().optional(),
})

export const auditRoutes = new Hono<{ Variables: AppVariables }>()
  .use(requireAuth)

  /** The caller's own audit trail (actions they initiated), newest first. */
  .get('/audit', validate('query', listQuerySchema), async (c) => {
    const db = getDb()
    const userId = c.get('user').id
    const { limit, offset, entityType, entityId } = c.req.valid('query')

    const conditions = [eq(auditLog.actorUserId, userId)]
    if (entityType) conditions.push(eq(auditLog.entityType, entityType))
    if (entityId) conditions.push(eq(auditLog.entityId, entityId))

    const rows = await db
      .select()
      .from(auditLog)
      .where(and(...conditions))
      .orderBy(desc(auditLog.createdAt))
      .limit(limit)
      .offset(offset)

    return c.json({ audit: rows, limit, offset })
  })
