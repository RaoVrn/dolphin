import { eq } from 'drizzle-orm'
import { Hono } from 'hono'

import { jobs } from '@dolphin/db'
import { notFound } from '@dolphin/shared'

import { getDb } from '../../lib/db.js'
import { requireAuth } from '../../middleware/auth.js'
import type { AppVariables } from '../../types.js'

export const jobsRoutes = new Hono<{ Variables: AppVariables }>()
  .use(requireAuth)

  /**
   * Job status by id. Payload is intentionally not exposed.
   * TODO(authz): scope to jobs whose subject entity is owned by the caller
   * once jobs carry a userId column.
   */
  .get('/jobs/:id', async (c) => {
    const db = getDb()
    const rows = await db
      .select({
        id: jobs.id,
        type: jobs.type,
        status: jobs.status,
        attempts: jobs.attempts,
        maxAttempts: jobs.maxAttempts,
        runAt: jobs.runAt,
        startedAt: jobs.startedAt,
        completedAt: jobs.completedAt,
        failedAt: jobs.failedAt,
        error: jobs.error,
        createdAt: jobs.createdAt,
      })
      .from(jobs)
      .where(eq(jobs.id, c.req.param('id')))
      .limit(1)

    if (!rows[0]) throw notFound('job not found')
    return c.json({ job: rows[0] })
  })
