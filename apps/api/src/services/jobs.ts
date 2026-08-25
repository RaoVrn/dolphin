import { and, count, desc, eq, type SQL } from 'drizzle-orm'

import { jobs, type Database } from '@dolphin/db'
import { notFound, type JobStatus } from '@dolphin/shared'

export interface JobListFilters {
  status?: JobStatus
  type?: string
  limit: number
  offset: number
}

/** Job fields safe to expose — payload is intentionally excluded. */
const safeJobColumns = {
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
}

export const jobService = {
  /** Jobs belonging to the caller (user-scoped via jobs.userId). */
  async list(db: Database, userId: string, filters: JobListFilters) {
    const conditions: SQL[] = [eq(jobs.userId, userId)]
    if (filters.status) conditions.push(eq(jobs.status, filters.status))
    if (filters.type) conditions.push(eq(jobs.type, filters.type))
    const where = and(...conditions)

    const rows = await db
      .select(safeJobColumns)
      .from(jobs)
      .where(where)
      .orderBy(desc(jobs.createdAt))
      .limit(filters.limit)
      .offset(filters.offset)
    const totalRow = await db
      .select({ total: count(jobs.id) })
      .from(jobs)
      .where(where)

    return {
      jobs: rows,
      total: totalRow[0]?.total ?? 0,
      limit: filters.limit,
      offset: filters.offset,
    }
  },

  async get(db: Database, userId: string, jobId: string) {
    const rows = await db
      .select(safeJobColumns)
      .from(jobs)
      .where(and(eq(jobs.id, jobId), eq(jobs.userId, userId)))
      .limit(1)
    if (!rows[0]) throw notFound('job not found')
    return rows[0]
  },
}
