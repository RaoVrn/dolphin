import { fileURLToPath } from 'node:url'

import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'
import { afterAll, beforeAll } from 'vitest'

import { createDb, type Database } from '../src/index.js'

/**
 * Tests run against an ISOLATED database (`dolphin_test`, derived from
 * DATABASE_URL_TEST or defaulting to the local cluster). The development
 * database (DATABASE_URL) is never touched.
 */
export const TEST_DB_URL =
  process.env.DATABASE_URL_TEST ?? 'postgresql://localhost:5432/dolphin_test'

const url = new URL(TEST_DB_URL)
const TEST_DB_NAME = url.pathname.slice(1) || 'dolphin_test'

const ALL_TABLES = [
  'accounts',
  'audit_log',
  'campaign_contacts',
  'campaigns',
  'integrations',
  'jobs',
  'messages',
  'people',
  'sessions',
  'user_preferences',
  'user_profiles',
  'users',
  'workflow_events',
]

let db: Database | undefined

/** Create the test database if it does not exist yet. */
async function ensureDatabase(): Promise<void> {
  const adminUrl = new URL(TEST_DB_URL)
  adminUrl.pathname = '/postgres'
  const admin = postgres(adminUrl.toString(), { max: 1 })
  try {
    const rows = await admin`
      select 1 from pg_database where datname = ${TEST_DB_NAME}
    `
    if (rows.length === 0) {
      // postgres.js identifier escaping: admin('name') in a template emits an escaped identifier
      await admin`create database ${admin(TEST_DB_NAME)}`
    }
  } finally {
    await admin.end()
  }
}

export async function getTestDb(): Promise<Database> {
  if (!db) {
    await ensureDatabase()
    db = createDb(TEST_DB_URL)
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)),
    })
  }
  return db
}

/** Wipe every table between tests. */
export async function truncateAll(): Promise<void> {
  await (await getTestDb()).execute(sql`truncate table ${sql.raw(ALL_TABLES.join(', '))} cascade`)
}

export async function closeTestDb(): Promise<void> {
  if (db) {
    await db.$client.end()
    db = undefined
  }
}

beforeAll(async () => {
  await getTestDb()
})

afterAll(async () => {
  await closeTestDb()
})
