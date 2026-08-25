import { createHash, randomBytes } from 'node:crypto'

import { people, sessions, users, type Database } from '@dolphin/db'
import { createTestDbConnection, truncateAll as wipe } from '@dolphin/db/test-utils'
import type { Hono } from 'hono'
import { afterAll, beforeAll, beforeEach } from 'vitest'

import { createApp } from '../src/app.js'
import type { AppVariables } from '../src/types.js'

export const API_TEST_DB_URL = 'postgresql://localhost:5432/dolphin_test_api'

let db: Database | undefined
let app: Hono<{ Variables: AppVariables }> | undefined

export async function getDb(): Promise<Database> {
  db ??= await createTestDbConnection(API_TEST_DB_URL)
  return db
}

export function getApp(): Hono<{ Variables: AppVariables }> {
  app ??= createApp()
  return app
}

/** Create a user + session; returns the bearer token. */
export async function createUser(
  db: Database,
  email: string,
): Promise<{ id: string; token: string }> {
  const [user] = await db
    .insert(users)
    .values({ email, name: email.split('@')[0] })
    .returning({ id: users.id })
  const token = randomBytes(32).toString('base64url')
  await db.insert(sessions).values({
    userId: user!.id,
    tokenHash: createHash('sha256').update(token).digest('hex'),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  })
  return { id: user!.id, token }
}

export function authHeaders(token: string, extra: Record<string, string> = {}) {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...extra }
}

export async function api(path: string, init?: RequestInit) {
  return getApp().request(path, init)
}

/** Insert a person directly (as a discovery source would). */
export async function insertPerson(
  db: Database,
  fullName: string,
  fields: Partial<typeof people.$inferInsert> = {},
) {
  const [person] = await db
    .insert(people)
    .values({ fullName, source: 'test', technologies: [], ...fields })
    .returning()
  return person!
}

beforeAll(async () => {
  await getDb()
})

beforeEach(async () => {
  await wipe(await getDb())
})

afterAll(async () => {
  app = undefined
  await db?.$client.end()
  db = undefined
})
