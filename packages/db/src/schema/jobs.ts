import { index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

import { users } from './users.js'

export const jobStatusEnum = pgEnum('job_status', [
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
])

/**
 * Database-backed background job queue (Postgres, SKIP LOCKED claiming —
 * see @dolphin/jobs). No external broker required; can be swapped for
 * SQS/BullMQ later without changing handler contracts.
 *
 * Idempotency: `idempotencyKey` is unique — enqueueing with an existing key
 * is a no-op, so producers can safely retry. Handlers must also be
 * idempotent since a job may be re-queued after a worker crash.
 */
export const jobs = pgTable(
  'jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** Owner (set by API enqueues); null for system jobs. Enables per-user job listing. */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: jobStatusEnum('status').notNull().default('queued'),
    /** Higher priority is claimed first. */
    priority: integer('priority').notNull().default(0),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    runAt: timestamp('run_at', { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    failedAt: timestamp('failed_at', { withTimezone: true }),
    error: text('error'),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  // Matches the worker claim query:
  //   where status = 'queued' and run_at <= now()
  //   order by priority desc, run_at asc limit 1 for update skip locked
  (t) => [
    index('jobs_claim_idx').on(t.status, t.priority, t.runAt),
    index('jobs_user_idx').on(t.userId),
  ],
)
