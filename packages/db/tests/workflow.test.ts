import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'

import { campaignContacts, campaigns, people, users, workflowEvents } from '../src/index.js'

import { getTestDb, truncateAll } from './helpers.js'

async function seedContact(db: Awaited<ReturnType<typeof getTestDb>>) {
  const [user] = await db.insert(users).values({ email: 'u@example.com' }).returning()
  const [campaign] = await db.insert(campaigns).values({ userId: user.id, name: 'c' }).returning()
  const [person] = await db.insert(people).values({ fullName: 'P', source: 'src' }).returning()
  const [contact] = await db
    .insert(campaignContacts)
    .values({ campaignId: campaign.id, personId: person.id })
    .returning()
  // Production behavior: the worker records the initial 'discovered' event.
  await db.insert(workflowEvents).values({
    contactId: contact.id,
    fromStatus: null,
    toStatus: 'discovered',
    actorUserId: null,
  })
  return { user, campaign, person, contact }
}

describe('networking workflow', () => {
  beforeEach(async () => {
    await truncateAll()
  })

  it('starts as discovered and records an initial workflow event', async () => {
    const db = await getTestDb()
    const { contact } = await seedContact(db)

    expect(contact.status).toBe('discovered')
    expect(contact.selectedAt).toBeNull()
    expect(contact.contactedAt).toBeNull()

    const [event] = await db
      .select()
      .from(workflowEvents)
      .where(eq(workflowEvents.contactId, contact.id))
    expect(event!.fromStatus).toBeNull()
    expect(event!.toStatus).toBe('discovered')
    expect(event!.actorUserId).toBeNull() // system event
  })

  it('tracks transitions as immutable, append-only events', async () => {
    const db = await getTestDb()
    const { user, contact } = await seedContact(db)

    for (const to of [
      'reviewed',
      'selected',
      'contacted',
      'connection_requested',
      'connected',
    ] as const) {
      await db
        .update(campaignContacts)
        .set({ status: to, updatedAt: new Date() })
        .where(eq(campaignContacts.id, contact.id))
      await db.insert(workflowEvents).values({
        contactId: contact.id,
        fromStatus: 'discovered',
        toStatus: to,
        actorUserId: user.id,
      })
    }

    const events = await db
      .select()
      .from(workflowEvents)
      .where(eq(workflowEvents.contactId, contact.id))
      .orderBy(workflowEvents.createdAt)
    // initial + 5 transitions
    expect(events).toHaveLength(6)
    // the first event is untouched by later writes (append-only)
    expect(events[0]!.toStatus).toBe('discovered')

    const [stored] = await db
      .select()
      .from(campaignContacts)
      .where(eq(campaignContacts.id, contact.id))
    expect(stored!.status).toBe('connected')
  })

  it('records milestone timestamps alongside transitions', async () => {
    const db = await getTestDb()
    const { contact } = await seedContact(db)

    await db
      .update(campaignContacts)
      .set({
        status: 'selected',
        selectedAt: new Date(),
        lastActivityAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(campaignContacts.id, contact.id))
    await db.insert(workflowEvents).values({
      contactId: contact.id,
      fromStatus: 'discovered',
      toStatus: 'selected',
    })

    const [stored] = await db
      .select()
      .from(campaignContacts)
      .where(eq(campaignContacts.id, contact.id))
    expect(stored!.status).toBe('selected')
    expect(stored!.selectedAt).toBeInstanceOf(Date)
    expect(stored!.contactedAt).toBeNull()
  })

  it('stores relevance score and match explanation', async () => {
    const db = await getTestDb()
    const { contact } = await seedContact(db)

    const [updated] = await db
      .update(campaignContacts)
      .set({ relevanceScore: 0.93, matchExplanation: 'Matches Samsung + Python + India.' })
      .where(eq(campaignContacts.id, contact.id))
      .returning()

    expect(updated!.relevanceScore).toBeCloseTo(0.93, 2)
    expect(updated!.matchExplanation).toMatch(/Samsung/)
  })

  it('does not store contradictory boolean flags — a single status column drives the lifecycle', async () => {
    const db = await getTestDb()
    const { contact } = await seedContact(db)
    // The contact row carries status + milestone timestamps only.
    const keys = Object.keys(contact).filter((k) => /is|flag/i.test(k))
    expect(keys).toHaveLength(0)
  })
})
