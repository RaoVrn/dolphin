import { createDb, type Database } from '@dolphin/db'
import { AppError } from '@dolphin/shared'

import { env } from '../env.js'

let db: Database | undefined

/** Lazily created DB singleton — throws a clear 503 when DATABASE_URL is missing. */
export function getDb(): Database {
  if (!env.DATABASE_URL) {
    throw new AppError(503, 'DATABASE_NOT_CONFIGURED', 'DATABASE_URL is not set')
  }
  db ??= createDb(env.DATABASE_URL)
  return db
}
