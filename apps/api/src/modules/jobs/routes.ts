import { Hono } from 'hono'
import { z } from 'zod'

import { jobPayloadSchemas, paginationSchema, type JobType } from '@dolphin/shared'

import { getDb } from '../../lib/db.js'
import { validate } from '../../lib/validate.js'
import { requireAuth } from '../../middleware/auth.js'
import { requireAuthenticatedUser } from '../../services/auth.js'
import { jobService } from '../../services/jobs.js'
import type { AppVariables } from '../../types.js'

const listQuerySchema = paginationSchema.extend({
  status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']).optional(),
  type: z.string().min(1).max(100).optional(),
})

/**
 * Jobs are read-only via the API (no execution controls) and scoped to the
 * caller's own jobs (jobs.userId). Payloads are never exposed.
 */
export const jobsRoutes = new Hono<{ Variables: AppVariables }>()
  .use(requireAuth)

  .get('/jobs', validate('query', listQuerySchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const { limit, offset, status, type } = c.req.valid('query')
    const result = await jobService.list(db, user.id, { status, type, limit, offset })
    return c.json(result)
  })

  .get('/jobs/:id', async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const job = await jobService.get(db, user.id, c.req.param('id'))
    return c.json({ job })
  })

// Allowlist check used by future job-creation endpoints — job types are
// never client-arbitrary: they must exist in the shared job schema registry.
export function isAllowedJobType(type: string): type is JobType {
  return type in jobPayloadSchemas
}
