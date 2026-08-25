import { afterAll, beforeAll } from 'vitest'

import {
  closeTestDbConnection,
  createTestDbConnection,
  truncateAll as truncateAllFor,
  type Database,
} from '../src/test-utils.js'

/**
 * Default test database for the @dolphin/db suite (isolated from the
 * development database). Tests in other packages use their own databases
 * via @dolphin/db/test-utils.
 */
export const TEST_DB_URL =
  process.env.DATABASE_URL_TEST ?? 'postgresql://localhost:5432/dolphin_test'

export async function getTestDb(): Promise<Database> {
  return createTestDbConnection(TEST_DB_URL)
}

export async function truncateAll(db?: Database): Promise<void> {
  return truncateAllFor(db ?? (await getTestDb()))
}

export async function closeTestDb(): Promise<void> {
  await closeTestDbConnection(TEST_DB_URL)
}

beforeAll(async () => {
  await getTestDb()
})

afterAll(async () => {
  await closeTestDb()
})
