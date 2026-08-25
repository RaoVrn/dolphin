import { and, desc, eq, ilike, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'

import { people } from '@dolphin/db'
import { notFound, paginationSchema } from '@dolphin/shared'

import { getDb } from '../../lib/db.js'
import { validate } from '../../lib/validate.js'
import { requireAuth } from '../../middleware/auth.js'
import { requireAuthenticatedUser } from '../../services/auth.js'
import type { AppVariables } from '../../types.js'

const listQuerySchema = paginationSchema.extend({
  search: z.string().min(1).max(200).optional(),
  company: z.string().min(1).max(300).optional(),
  title: z.string().min(1).max(300).optional(),
  location: z.string().min(1).max(300).optional(),
  source: z.string().min(1).max(100).optional(),
  technology: z.string().min(1).max(100).optional(),
})

export const peopleRoutes = new Hono<{ Variables: AppVariables }>()
  .use(requireAuth)

  /**
   * People are normalized *external, public* profiles, so they are readable
   * by any authenticated user. Private workflow state/messages live on
   * campaign_contacts and are scoped by campaign ownership.
   */
  .get('/people', validate('query', listQuerySchema), async (c) => {
    const db = getDb()
    requireAuthenticatedUser(c)
    const { limit, offset, search, company, title, location, source, technology } =
      c.req.valid('query')

    const conditions = []
    if (search) conditions.push(ilike(people.fullName, `%${search}%`))
    if (company) conditions.push(eq(people.company, company))
    if (title) conditions.push(ilike(people.title, `%${title}%`))
    if (location) conditions.push(ilike(people.location, `%${location}%`))
    if (source) conditions.push(eq(people.source, source))
    if (technology) conditions.push(sql`${people.technologies} ? ${technology}`)

    const rows = await db
      .select()
      .from(people)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(people.discoveredAt))
      .limit(limit)
      .offset(offset)

    const totalRow = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(people)
      .where(conditions.length > 0 ? and(...conditions) : undefined)

    return c.json({ people: rows, total: totalRow[0]?.total ?? 0, limit, offset })
  })

  .get('/people/:id', async (c) => {
    const db = getDb()
    requireAuthenticatedUser(c)
    const rows = await db
      .select()
      .from(people)
      .where(eq(people.id, c.req.param('id')))
      .limit(1)
    if (!rows[0]) throw notFound('person not found')
    return c.json({ person: rows[0] })
  })
