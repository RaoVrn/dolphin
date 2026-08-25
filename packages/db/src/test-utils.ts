import { fileURLToPath } from 'node:url'

import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'

import { createDb, type Database } from './index.js'

/**
 * Shared test-database utilities (used by @dolphin/db tests and apps/api
 * tests). Each caller uses its OWN isolated database — the development
 * database (DATABASE_URL) is never touched.
 */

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

const connections = new Map<string, Database>()

/** Create the database if missing, then run migrations. Cached per URL. */
export async function createTestDbConnection(testDbUrl: string): Promise<Database> {
  const cached = connections.get(testDbUrl)
  if (cached) return cached

  const url = new URL(testDbUrl)
  const dbName = url.pathname.slice(1) || 'test'

  // Connect to the maintenance database to create the test DB if needed.
  const adminUrl = new URL(testDbUrl)
  adminUrl.pathname = '/postgres'
  const admin = postgres(adminUrl.toString(), { max: 1 })
  try {
    const rows = await admin`select 1 from pg_database where datname = ${dbName}`
    if (rows.length === 0) {
      // postgres.js identifier escaping: admin('name') in a template emits an escaped identifier
      await admin`create database ${admin(dbName)}`
    }
  } finally {
    await admin.end()
  }

  const db = createDb(testDbUrl)
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) })
  connections.set(testDbUrl, db)
  return db
}

/** Wipe every table between tests. */
export async function truncateAll(db: Database): Promise<void> {
  await db.execute(sql`truncate table ${sql.raw(ALL_TABLES.join(', '))} cascade`)
}

/** Close the connection for one URL (call in afterAll). */
export async function closeTestDbConnection(testDbUrl: string): Promise<void> {
  const db = connections.get(testDbUrl)
  if (db) {
    await db.$client.end()
    connections.delete(testDbUrl)
  }
}
