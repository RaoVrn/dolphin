import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'

import { campaigns, users } from '../src/index.js'

import { getTestDb, truncateAll } from './helpers.js'

describe('campaigns', () => {
  beforeEach(async () => {
    await truncateAll()
  })

  it('creates a campaign and round-trips the JSONB filters', async () => {
    const db = await getTestDb()
    const [user] = await db.insert(users).values({ email: 'u@example.com' }).returning()
    const filters = {
      companies: ['Samsung'],
      titles: ['Software Engineer'],
      technologies: ['Python'],
      locations: ['India'],
      seniorities: ['mid', 'senior'],
      keywords: ['machine learning'],
    }
    const [campaign] = await db
      .insert(campaigns)
      .values({ userId: user.id, name: 'Python Engineers at Samsung', filters })
      .returning()

    const [stored] = await db.select().from(campaigns).where(eq(campaigns.id, campaign.id)).limit(1)
    expect(stored!.name).toBe('Python Engineers at Samsung')
    expect(stored!.filters).toEqual(filters)
  })

  it('supports the full status lifecycle', async () => {
    const db = await getTestDb()
    const [user] = await db.insert(users).values({ email: 'u@example.com' }).returning()
    const [campaign] = await db.insert(campaigns).values({ userId: user.id, name: 'c' }).returning()

    for (const status of ['draft', 'active', 'paused', 'completed', 'archived'] as const) {
      const [updated] = await db
        .update(campaigns)
        .set({ status, updatedAt: new Date() })
        .where(eq(campaigns.id, campaign.id))
        .returning({ status: campaigns.status })
      expect(updated!.status).toBe(status)
    }
  })

  it('deleting a user cascades their campaigns', async () => {
    const db = await getTestDb()
    const [user] = await db.insert(users).values({ email: 'u@example.com' }).returning()
    await db.insert(campaigns).values({ userId: user.id, name: 'c1' })
    await db.insert(campaigns).values({ userId: user.id, name: 'c2' })

    await db.delete(users).where(eq(users.id, user.id))

    const remaining = await db.select().from(campaigns)
    expect(remaining).toHaveLength(0)
  })

  it('scopes campaigns per user (no cross-user leakage at the data level)', async () => {
    const db = await getTestDb()
    const [u1] = await db.insert(users).values({ email: 'a@example.com' }).returning()
    const [u2] = await db.insert(users).values({ email: 'b@example.com' }).returning()
    await db.insert(campaigns).values({ userId: u1.id, name: 'u1 campaign' })

    const u2Campaigns = await db.select().from(campaigns).where(eq(campaigns.userId, u2.id))
    expect(u2Campaigns).toHaveLength(0)
  })
})
