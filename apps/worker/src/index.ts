import { sql } from 'drizzle-orm'

import { createDb } from '@dolphin/db'
import { createWorker } from '@dolphin/jobs'
import { createLogger } from '@dolphin/shared'

import { env } from './env.js'
import { registerHandlers } from './handlers.js'

const logger = createLogger({ service: 'worker', level: env.LOG_LEVEL })
const db = createDb(env.DATABASE_URL)

// Warn (but keep running — the DB may come up later) when Postgres is
// unreachable at boot, so a misconfigured DATABASE_URL is obvious.
try {
  await db.execute(sql`select 1`)
  logger.info('database reachable')
} catch (error) {
  logger.error(
    'database unreachable at boot — worker will keep retrying. Ensure Postgres is ' +
      'running and DATABASE_URL points at an existing database.',
    { error: error instanceof Error ? error.message : String(error) },
  )
}

const worker = createWorker({ db, logger, pollIntervalMs: env.POLL_INTERVAL_MS })
registerHandlers(worker)

await worker.start()
logger.info('dolphin worker running', {
  pollIntervalMs: env.POLL_INTERVAL_MS,
  aiProvider: env.AI_PROVIDER,
  peopleSource: env.PEOPLE_SOURCE,
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    logger.info('shutdown signal received', { signal })
    void worker.stop().then(() => process.exit(0))
  })
}
