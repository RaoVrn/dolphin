import { eq } from 'drizzle-orm'
import { jobs } from '@dolphin/db'
import type { Database } from '@dolphin/db'
import { jobPayloadSchemas, type JobPayload, type JobType } from '@dolphin/shared'

export interface EnqueueOptions<T extends JobType> {
  type: T
  payload: JobPayload<T>
  /** Unique key — enqueueing twice with the same key is a no-op (safe retries). */
  idempotencyKey: string
  /** Owner of the job (set by API enqueues) — enables per-user job listing. */
  userId?: string
  priority?: number
  runAt?: Date
  maxAttempts?: number
}

export interface EnqueueResult {
  id: string
  /** False when a job with the same idempotency key already existed. */
  created: boolean
}

export interface JobQueue {
  enqueue<T extends JobType>(options: EnqueueOptions<T>): Promise<EnqueueResult>
}

/**
 * Postgres-backed job queue. Payloads are validated at enqueue time against
 * the shared job schemas so invalid work never enters the queue.
 */
export function createJobQueue(db: Database): JobQueue {
  return {
    async enqueue({ type, payload, idempotencyKey, userId, priority, runAt, maxAttempts }) {
      const parsed = jobPayloadSchemas[type].parse(payload)

      const inserted = await db
        .insert(jobs)
        .values({
          type,
          payload: parsed,
          idempotencyKey,
          ...(userId ? { userId } : {}),
          ...(priority !== undefined ? { priority } : {}),
          ...(runAt ? { runAt } : {}),
          ...(maxAttempts !== undefined ? { maxAttempts } : {}),
        })
        .onConflictDoNothing({ target: jobs.idempotencyKey })
        .returning({ id: jobs.id })

      const created = inserted[0]
      if (created) return { id: created.id, created: true }

      const existing = await db
        .select({ id: jobs.id })
        .from(jobs)
        .where(eq(jobs.idempotencyKey, idempotencyKey))
        .limit(1)

      const row = existing[0]
      if (!row) throw new Error(`job with idempotency key "${idempotencyKey}" not found`)
      return { id: row.id, created: false }
    },
  }
}
