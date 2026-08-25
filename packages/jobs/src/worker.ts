import { eq, sql } from 'drizzle-orm'
import { jobs } from '@dolphin/db'
import type { Database } from '@dolphin/db'
import { jobPayloadSchemas, type JobType, type Logger } from '@dolphin/shared'

export interface ClaimedJob {
  id: string
  type: string
  payload: Record<string, unknown>
  attempts: number
  maxAttempts: number
  idempotencyKey: string
}

export interface JobContext {
  job: ClaimedJob
  logger: Logger
  db: Database
}

export type JobHandler = (payload: never, ctx: JobContext) => Promise<void>

export interface WorkerOptions {
  db: Database
  logger: Logger
  /** Poll interval when the queue is empty. Default 2000ms. */
  pollIntervalMs?: number
  /** Jobs stuck in 'running' longer than this are re-queued on boot (crash recovery). Default 10min. */
  staleAfterMs?: number
}

const BASE_BACKOFF_MS = 5_000
const MAX_BACKOFF_MS = 15 * 60_000

function backoffMs(attempts: number): number {
  return Math.min(BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1), MAX_BACKOFF_MS)
}

/**
 * Polling worker over the Postgres `jobs` table. Claims with
 * SELECT ... FOR UPDATE SKIP LOCKED so multiple worker processes can run
 * concurrently. Retries failed jobs with exponential backoff; gives up
 * (status 'failed') after maxAttempts.
 */
export function createWorker({
  db,
  logger,
  pollIntervalMs = 2000,
  staleAfterMs = 600_000,
}: WorkerOptions) {
  const handlers = new Map<JobType, JobHandler>()
  let running = false
  let inFlight: Promise<void> | null = null

  async function claim(): Promise<ClaimedJob | undefined> {
    const rows = await db.execute(sql`
      update jobs
      set status = 'running', started_at = now(), attempts = attempts + 1, updated_at = now()
      where id = (
        select id from jobs
        where status = 'queued' and run_at <= now()
        order by priority desc, run_at asc
        limit 1
        for update skip locked
      )
      returning id, type, payload, attempts, max_attempts as "maxAttempts", idempotency_key as "idempotencyKey"
    `)
    return rows[0] as ClaimedJob | undefined
  }

  async function succeed(id: string): Promise<void> {
    await db
      .update(jobs)
      .set({ status: 'succeeded', completedAt: new Date(), updatedAt: new Date() })
      .where(eq(jobs.id, id))
  }

  async function fail(job: ClaimedJob, error: unknown): Promise<void> {
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error)
    const exhausted = job.attempts >= job.maxAttempts
    await db
      .update(jobs)
      .set({
        status: exhausted ? 'failed' : 'queued',
        error: message.slice(0, 4000),
        runAt: new Date(Date.now() + backoffMs(job.attempts)),
        failedAt: exhausted ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(jobs.id, job.id))
  }

  async function processOne(): Promise<boolean> {
    const job = await claim()
    if (!job) return false

    const log = logger.child({ jobId: job.id, jobType: job.type, attempt: job.attempts })
    const handler = handlers.get(job.type as JobType)

    try {
      if (!handler) throw new Error(`no handler registered for job type "${job.type}"`)

      // Validate again on dequeue — a bad payload fails permanently instead of looping.
      const schema = jobPayloadSchemas[job.type as JobType]
      if (!schema) throw new Error(`unknown job type "${job.type}"`)
      let payload: unknown
      try {
        payload = schema.parse(job.payload)
      } catch (err) {
        await db
          .update(jobs)
          .set({
            status: 'failed',
            error: `invalid payload: ${String(err)}`,
            failedAt: new Date(),
          })
          .where(eq(jobs.id, job.id))
        log.error('job failed: invalid payload', { error: String(err) })
        return true
      }

      log.info('job started')
      await (handler as (p: unknown, ctx: JobContext) => Promise<void>)(payload, {
        job,
        logger: log,
        db,
      })
      await succeed(job.id)
      log.info('job succeeded')
    } catch (error) {
      await fail(job, error)
      log.error('job failed', { error: error instanceof Error ? error.message : String(error) })
    }
    return true
  }

  /** Re-queue jobs whose worker died mid-run. Never throws — a database
   *  that is down at boot must not crash the worker; the loop keeps retrying. */
  async function recoverStale(): Promise<void> {
    try {
      const result = await db.execute(sql`
        update jobs
        set status = 'queued', started_at = null, updated_at = now()
        where status = 'running'
          and started_at < now() - (${staleAfterMs} * interval '1 millisecond')
      `)
      const count = result.count ?? 0
      if (count > 0) logger.warn('re-queued stale running jobs', { count })
    } catch (error) {
      logger.warn('stale-job recovery skipped (database unreachable?)', {
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  // Repeated failures (e.g. database down) are logged once, then suppressed
  // until the worker recovers — avoids log spam on every poll cycle.
  let consecutiveFailures = 0

  async function loop(): Promise<void> {
    while (running) {
      try {
        const didWork = await processOne()
        if (consecutiveFailures > 0) {
          logger.info('worker recovered', { missedCycles: consecutiveFailures })
          consecutiveFailures = 0
        }
        if (!didWork) await sleep(pollIntervalMs)
      } catch (error) {
        consecutiveFailures += 1
        if (consecutiveFailures === 1) {
          logger.error('worker loop error (repeats suppressed until recovery)', {
            error: error instanceof Error ? error.message : String(error),
          })
        }
        await sleep(pollIntervalMs)
      }
    }
  }

  return {
    register<T extends JobType>(
      type: T,
      handler: (payload: unknown, ctx: JobContext) => Promise<void>,
    ) {
      handlers.set(type, handler as JobHandler)
      return this
    },
    async start(): Promise<void> {
      running = true
      await recoverStale()
      logger.info('worker started', { pollIntervalMs })
      inFlight = loop()
    },
    async stop(): Promise<void> {
      running = false
      await inFlight
      logger.info('worker stopped')
    },
  }
}

export type Worker = ReturnType<typeof createWorker>
