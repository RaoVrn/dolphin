import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'

import { campaignContacts, campaigns, messages, people, users } from '../src/index.js'

import { getTestDb, truncateAll } from './helpers.js'

async function seedContact(db: Awaited<ReturnType<typeof getTestDb>>) {
  const [user] = await db.insert(users).values({ email: 'u@example.com' }).returning()
  const [campaign] = await db.insert(campaigns).values({ userId: user.id, name: 'c' }).returning()
  const [person] = await db.insert(people).values({ fullName: 'P', source: 'src' }).returning()
  const [contact] = await db
    .insert(campaignContacts)
    .values({ campaignId: campaign.id, personId: person.id })
    .returning()
  return { user, campaign, person, contact }
}

describe('messages', () => {
  beforeEach(async () => {
    await truncateAll()
  })

  it('persists a generated message as a draft — never auto-marked sent', async () => {
    const db = await getTestDb()
    const { contact } = await seedContact(db)

    const [message] = await db
      .insert(messages)
      .values({
        contactId: contact.id,
        channel: 'connection_note',
        body: 'Hi P, your profile stood out…',
        status: 'draft',
        generatedBy: 'ai',
        provider: 'demo',
        model: 'demo-model-v1',
        promptVersion: 'demo-v1',
        usage: { inputTokens: 128, outputTokens: 42 },
      })
      .returning()

    expect(message!.status).toBe('draft')
    expect(message!.provider).toBe('demo')
    expect(message!.model).toBe('demo-model-v1')
    expect(message!.promptVersion).toBe('demo-v1')
    expect(message!.usage).toEqual({ inputTokens: 128, outputTokens: 42 })
  })

  it('round-trips a user-approved message without AI provenance', async () => {
    const db = await getTestDb()
    const { contact } = await seedContact(db)

    const [message] = await db
      .insert(messages)
      .values({
        contactId: contact.id,
        channel: 'inmail',
        subject: 'Re: hello',
        body: 'Thanks for connecting!',
        status: 'approved',
        generatedBy: 'user',
      })
      .returning()

    expect(message!.status).toBe('approved')
    expect(message!.generatedBy).toBe('user')
    expect(message!.provider).toBeNull()
    expect(message!.subject).toBe('Re: hello')
  })

  it('cascades messages when their contact is deleted', async () => {
    const db = await getTestDb()
    const { contact } = await seedContact(db)
    await db
      .insert(messages)
      .values({ contactId: contact.id, channel: 'email', body: 'x', status: 'draft' })

    await db.delete(campaignContacts).where(eq(campaignContacts.id, contact.id))

    const remaining = await db.select().from(messages)
    expect(remaining).toHaveLength(0)
  })

  it('requires a valid contact FK', async () => {
    const db = await getTestDb()
    await expect(
      db.insert(messages).values({
        contactId: '00000000-0000-0000-0000-000000000000',
        channel: 'email',
        body: 'x',
      }),
    ).rejects.toThrow()
  })
})
