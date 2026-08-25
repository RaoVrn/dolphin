import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'

import { auditLog, campaignContacts, campaigns, messages, people, users } from '../src/index.js'

import { getTestDb, truncateAll } from './helpers.js'

async function seedEverything(db: Awaited<ReturnType<typeof getTestDb>>) {
  const [user] = await db.insert(users).values({ email: 'u@example.com' }).returning()
  const [campaign] = await db.insert(campaigns).values({ userId: user.id, name: 'c' }).returning()
  const [person] = await db.insert(people).values({ fullName: 'P', source: 'src' }).returning()
  const [contact] = await db
    .insert(campaignContacts)
    .values({ campaignId: campaign.id, personId: person.id })
    .returning()
  await db
    .insert(messages)
    .values({ contactId: contact.id, channel: 'email', body: 'x', status: 'draft' })
  await db.insert(auditLog).values({
    actorUserId: user.id,
    action: 'contact.transitioned',
    entityType: 'campaign_contact',
    entityId: contact.id,
    campaignId: campaign.id,
    personId: person.id,
  })
  return { user, campaign, person, contact }
}

describe('audit log (activity history)', () => {
  beforeEach(async () => {
    await truncateAll()
  })

  it('is retained after campaign deletion (only campaignId is nulled)', async () => {
    const db = await getTestDb()
    const { campaign, contact, person } = await seedEverything(db)

    await db.delete(campaigns).where(eq(campaigns.id, campaign.id))

    // Audit history survives; the campaign reference is cleared (set null),
    // and the contact/events/messages cascade with the campaign.
    const [entry] = await db.select().from(auditLog)
    expect(entry).toBeDefined()
    expect(entry!.campaignId).toBeNull()
    expect(entry!.personId).toBe(person.id)
    expect(entry!.entityId).toBe(contact.id)

    const contacts = await db.select().from(campaignContacts)
    expect(contacts).toHaveLength(0)
  })

  it('is retained after user deletion (actorUserId is nulled)', async () => {
    const db = await getTestDb()
    const { user } = await seedEverything(db)

    await db.delete(users).where(eq(users.id, user.id))

    const [entry] = await db.select().from(auditLog)
    expect(entry).toBeDefined()
    expect(entry!.actorUserId).toBeNull()
    expect(entry!.action).toBe('contact.transitioned')
  })

  it('is retained after person deletion (personId is nulled)', async () => {
    const db = await getTestDb()
    const { person } = await seedEverything(db)

    await db.delete(people).where(eq(people.id, person.id))

    const [entry] = await db.select().from(auditLog)
    expect(entry).toBeDefined()
    expect(entry!.personId).toBeNull()
  })

  it('records failure entries with result + error', async () => {
    const db = await getTestDb()
    const { campaign, person } = await seedEverything(db)

    await db.insert(auditLog).values({
      actorUserId: null,
      action: 'message.generated',
      entityType: 'message',
      campaignId: campaign.id,
      personId: person.id,
      result: 'failure',
      error: 'provider timeout',
    })

    const [failed] = await db.select().from(auditLog).where(eq(auditLog.result, 'failure'))
    expect(failed!.error).toBe('provider timeout')
  })

  it('rejects invalid actor FKs but allows system rows (null actor)', async () => {
    const db = await getTestDb()
    await db.insert(auditLog).values({
      actorUserId: null,
      action: 'campaign.processed',
      entityType: 'campaign',
      result: 'success',
    })
    await expect(
      db.insert(auditLog).values({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        actorUserId: '00000000-0000-0000-0000-000000000000' as any,
        action: 'x',
        entityType: 'x',
      }),
    ).rejects.toThrow()
  })
})
