import { sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'

import { campaignContacts, campaigns, people, users } from '../src/index.js'

import { getTestDb, truncateAll } from './helpers.js'

describe('people', () => {
  beforeEach(async () => {
    await truncateAll()
  })

  it('stores only the required fields — optional fields stay NULL', async () => {
    const db = await getTestDb()
    const [person] = await db
      .insert(people)
      .values({ fullName: 'Minimal Person', source: 'source-a' })
      .returning()

    expect(person.fullName).toBe('Minimal Person')
    expect(person.source).toBe('source-a')
    expect(person.headline).toBeNull()
    expect(person.company).toBeNull()
    expect(person.title).toBeNull()
    expect(person.location).toBeNull()
    expect(person.profileUrl).toBeNull()
    expect(person.bio).toBeNull()
    expect(person.technologies).toEqual([])
    expect(person.metadata).toEqual({})
  })

  it('dedupes by (source, externalId) with onConflictDoNothing', async () => {
    const db = await getTestDb()
    const values = { fullName: 'A', source: 'src', externalId: 'e1' }

    const [first] = await db.insert(people).values(values).returning({ id: people.id })
    const second = await db
      .insert(people)
      .values(values)
      .onConflictDoNothing()
      .returning({ id: people.id })

    expect(first!.id).toBeDefined()
    expect(second).toHaveLength(0)

    const all = await db.select().from(people)
    expect(all).toHaveLength(1)
  })

  it('upserts (source, externalId) pairs via onConflictDoUpdate', async () => {
    const db = await getTestDb()
    await db.insert(people).values({ fullName: 'Old Name', source: 'src', externalId: 'e1' })

    await db
      .insert(people)
      .values({
        fullName: 'New Name',
        source: 'src',
        externalId: 'e1',
        technologies: ['Python'],
      })
      .onConflictDoUpdate({
        target: [people.source, people.externalId],
        set: { fullName: 'New Name', technologies: ['Python'], updatedAt: new Date() },
      })

    const all = await db.select().from(people)
    expect(all).toHaveLength(1)
    expect(all[0]!.fullName).toBe('New Name')
    expect(all[0]!.technologies).toEqual(['Python'])
  })

  it('finds people by jsonb technology containment', async () => {
    const db = await getTestDb()
    await db
      .insert(people)
      .values({ fullName: 'Py Dev', source: 'src', technologies: ['Python', 'Go'] })
    await db
      .insert(people)
      .values({ fullName: 'JS Dev', source: 'src', technologies: ['TypeScript'] })

    const rows = await db
      .select({ fullName: people.fullName })
      .from(people)
      .where(sql`${people.technologies} ? 'Python'`)
    expect(rows.map((r) => r.fullName)).toEqual(['Py Dev'])
  })

  it('allows one person in multiple campaigns (relationship table)', async () => {
    const db = await getTestDb()
    const [user] = await db.insert(users).values({ email: 'u@example.com' }).returning()
    const [c1] = await db.insert(campaigns).values({ userId: user.id, name: 'c1' }).returning()
    const [c2] = await db.insert(campaigns).values({ userId: user.id, name: 'c2' }).returning()
    const [person] = await db.insert(people).values({ fullName: 'P', source: 'src' }).returning()

    await db.insert(campaignContacts).values({ campaignId: c1.id, personId: person.id })
    await db.insert(campaignContacts).values({ campaignId: c2.id, personId: person.id })

    const contacts = await db.select().from(campaignContacts)
    expect(contacts).toHaveLength(2)
    expect(contacts.every((c) => c.personId === person.id)).toBe(true)
  })
})
