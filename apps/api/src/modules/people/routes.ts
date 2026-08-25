import { and, desc, eq, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'

import { people } from '@dolphin/db'
import { notFound, paginationSchema } from '@dolphin/shared'

import { getDb } from '../../lib/db.js'
import { validate } from '../../lib/validate.js'
import { requireAuth } from '../../middleware/auth.js'
import type { AppVariables } from '../../types.js'

const listQuerySchema = paginationSchema.extend({
  company: z.string().min(1).max(300).optional(),
  source: z.string().min(1).max(100).optional(),
  technology: z.string().min(1).max(100).optional(),
})

export const peopleRoutes = new Hono<{ Variables: AppVariables }>()
  .use(requireAuth)

  /**
   * People are normalized *external, public* profiles (not user-private
   * data), so they are readable by any authenticated user. Workflow state
   * and messages — which are private — live on campaign_contacts and are
   * scoped by campaign ownership.
   */
  .get('/people', validate('query', listQuerySchema), async (c) => {
    const db = getDb()
    const { limit, offset, company, source, technology } = c.req.valid('query')

    const conditions = [
      ...(company ? [eq(people.company, company)] : []),
      ...(source ? [eq(people.source, source)] : []),
      // jsonb `?` operator: true when the string is an element of the technologies array
      ...(technology ? [sql`${people.technologies} ? ${technology}`] : []),
    ]

    const rows = await db
      .select()
      .from(people)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(people.discoveredAt))
      .limit(limit)
      .offset(offset)

    return c.json({ people: rows, limit, offset })
  })

  .get('/people/:id', async (c) => {
    const db = getDb()
    const rows = await db
      .select()
      .from(people)
      .where(eq(people.id, c.req.param('id')))
      .limit(1)
    if (!rows[0]) throw notFound('person not found')
    return c.json({ person: rows[0] })
  })
