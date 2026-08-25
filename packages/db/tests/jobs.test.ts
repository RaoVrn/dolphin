import { eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'

import { jobs } from '../src/index.js'

import { getTestDb, truncateAll } from './helpers.js'

/** Mirrors @dolphin/jobs enqueue semantics (kept inline to avoid a package cycle). */
async function enqueue(
  db: Awaited<ReturnType<typeof getTestDb>>,
  type: string,
  payload: Record<string, unknown>,
  idempotencyKey: string,
) {
  const inserted = await db
    .insert(jobs)
    .values({ type, payload, idempotencyKey })
    .onConflictDoNothing({ target: jobs.idempotencyKey })
    .returning({ id: jobs.id })
  if (inserted[0]) return { id: inserted[0].id, created: true }
  const existing = await db
    .select({ id: jobs.id })
    .from(jobs)
    .where(eq(jobs.idempotencyKey, idempotencyKey))
    .limit(1)
  return { id: existing[0]!.id, created: false }
}

describe('jobs (background job queue)', () => {
  beforeEach(async () => {
    await truncateAll()
  })

  it('inserts a queued job with defaults', async () => {
    const db = await getTestDb()
    const [job] = await db
      .insert(jobs)
      .values({ type: 'followup.check', payload: {}, idempotencyKey: 'k1' })
      .returning()

    expect(job!.status).toBe('queued')
    expect(job!.attempts).toBe(0)
    expect(job!.maxAttempts).toBe(5)
    expect(job!.priority).toBe(0)
    expect(job!.runAt).toBeInstanceOf(Date)
    expect(job!.startedAt).toBeNull()
    expect(job!.completedAt).toBeNull()
    expect(job!.failedAt).toBeNull()
  })

  it('enqueue is idempotent per idempotency key', async () => {
    const db = await getTestDb()
    const first = await enqueue(
      db,
      'campaign.process',
      { campaignId: '00000000-0000-0000-0000-000000000000' },
      'campaign:123',
    )
    const second = await enqueue(
      db,
      'campaign.process',
      { campaignId: '00000000-0000-0000-0000-000000000000' },
      'campaign:123',
    )
    const third = await enqueue(
      db,
      'campaign.process',
      { campaignId: '00000000-0000-0000-0000-000000000000' },
      'campaign:456',
    )

    expect(first.created).toBe(true)
    expect(second.created).toBe(false)
    expect(second.id).toBe(first.id)
    expect(third.created).toBe(true)

    const all = await db.select().from(jobs)
    expect(all).toHaveLength(2)
  })

  it('round-trips the JSONB payload', async () => {
    const db = await getTestDb()
    const payload = {
      campaignId: '00000000-0000-0000-0000-000000000000',
      filters: { companies: ['Samsung'] },
    }
    const [job] = await db
      .insert(jobs)
      .values({ type: 'campaign.process', payload, idempotencyKey: 'k' })
      .returning()
    expect(job!.payload).toEqual(payload)
  })

  it('tracks status transitions with completedAt/failedAt', async () => {
    const db = await getTestDb()
    const [job] = await db
      .insert(jobs)
      .values({ type: 'message.generate', payload: {}, idempotencyKey: 'k' })
      .returning()

    const [done] = await db
      .update(jobs)
      .set({ status: 'succeeded', completedAt: new Date(), updatedAt: new Date() })
      .where(eq(jobs.id, job!.id))
      .returning()
    expect(done!.status).toBe('succeeded')
    expect(done!.completedAt).toBeInstanceOf(Date)
    expect(done!.failedAt).toBeNull()

    const [failedJob] = await db
      .insert(jobs)
      .values({ type: 'profile.enrich', payload: {}, idempotencyKey: 'k2' })
      .returning()
    const [failed] = await db
      .update(jobs)
      .set({ status: 'failed', error: 'boom', failedAt: new Date(), updatedAt: new Date() })
      .where(eq(jobs.id, failedJob!.id))
      .returning()
    expect(failed!.status).toBe('failed')
    expect(failed!.failedAt).toBeInstanceOf(Date)
    expect(failed!.error).toBe('boom')
  })

  it('claims queued jobs with FOR UPDATE SKIP LOCKED (worker contract)', async () => {
    const db = await getTestDb()
    await db.insert(jobs).values([
      { type: 'followup.check', payload: {}, idempotencyKey: 'a' },
      { type: 'followup.check', payload: {}, idempotencyKey: 'b', priority: 5 },
    ])

    // Exact claim SQL used by @dolphin/jobs worker.
    const claim = sql`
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
    `
    const [claimed] = await db.execute(claim)
    expect(claimed!.idempotencyKey).toBe('b') // higher priority first
    expect(claimed!.attempts).toBe(1)

    const [b] = await db.select().from(jobs).where(eq(jobs.idempotencyKey, 'b'))
    expect(b!.status).toBe('running')
    expect(b!.startedAt).toBeInstanceOf(Date)

    const [second] = await db.execute(claim)
    expect(second!.idempotencyKey).toBe('a')

    const none = await db.execute(claim)
    expect(none).toHaveLength(0)
  })

  it('re-queues stale running jobs (crash recovery contract)', async () => {
    const db = await getTestDb()
    const [job] = await db
      .insert(jobs)
      .values({
        type: 'followup.check',
        payload: {},
        idempotencyKey: 'stale',
        status: 'running',
        startedAt: new Date(Date.now() - 15 * 60_000),
      })
      .returning()

    await db.execute(sql`
      update jobs
      set status = 'queued', started_at = null, updated_at = now()
      where status = 'running'
        and started_at < now() - (600000 * interval '1 millisecond')
    `)

    const [recovered] = await db.select().from(jobs).where(eq(jobs.id, job!.id))
    expect(recovered!.status).toBe('queued')
    expect(recovered!.startedAt).toBeNull()
  })
})
