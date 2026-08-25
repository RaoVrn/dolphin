import { beforeEach, describe, expect, it } from 'vitest'

import {
  campaignContacts,
  campaigns,
  jobs,
  people,
  users,
  workflowStatusEnum,
} from '../src/index.js'

import { getTestDb, truncateAll } from './helpers.js'

describe('schema constraints', () => {
  beforeEach(async () => {
    await truncateAll()
  })

  it('rejects duplicate user emails', async () => {
    const db = await getTestDb()
    await db.insert(users).values({ email: 'dup@example.com' })
    await expect(db.insert(users).values({ email: 'dup@example.com' })).rejects.toThrow()
  })

  it('rejects an invalid campaign status', async () => {
    const db = await getTestDb()
    const [user] = await db.insert(users).values({ email: 'u@example.com' }).returning()
    await expect(
      db
        .insert(campaigns)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .values({ userId: user.id, name: 'x', status: 'bogus' as any }),
    ).rejects.toThrow()
  })

  it('defaults campaign status to draft and filters to {}', async () => {
    const db = await getTestDb()
    const [user] = await db.insert(users).values({ email: 'u@example.com' }).returning()
    const [campaign] = await db
      .insert(campaigns)
      .values({ userId: user.id, name: 'My campaign' })
      .returning()
    expect(campaign.status).toBe('draft')
    expect(campaign.filters).toEqual({})
    expect(campaign.activatedAt).toBeNull()
  })

  it('enforces the workflow status enum on campaign_contacts', async () => {
    const db = await getTestDb()
    const [user] = await db.insert(users).values({ email: 'u@example.com' }).returning()
    const [campaign] = await db.insert(campaigns).values({ userId: user.id, name: 'c' }).returning()
    const [person] = await db.insert(people).values({ fullName: 'P', source: 'test' }).returning()
    await expect(
      db
        .insert(campaignContacts)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .values({ campaignId: campaign.id, personId: person.id, status: 'nope' as any }),
    ).rejects.toThrow()
  })

  it('allows every documented workflow status', async () => {
    const statuses = workflowStatusEnum.enumValues
    expect(statuses).toContain('discovered')
    expect(statuses).toContain('reviewed')
    expect(statuses).toContain('selected')
    expect(statuses).toContain('contacted')
    expect(statuses).toContain('connection_requested')
    expect(statuses).toContain('connected')
    expect(statuses).toContain('replied')
    expect(statuses).toContain('follow_up_required')
    expect(statuses).toContain('completed')
  })

  it('rejects duplicate (source, externalId) person rows', async () => {
    const db = await getTestDb()
    await db.insert(people).values({ fullName: 'A', source: 'src', externalId: 'e1' })
    await expect(
      db.insert(people).values({ fullName: 'A', source: 'src', externalId: 'e1' }),
    ).rejects.toThrow()
  })

  it('enforces the partial unique index on profile_url but allows NULL urls', async () => {
    const db = await getTestDb()
    await db.insert(people).values({ fullName: 'A', source: 's', profileUrl: 'https://x.dev/a' })
    await expect(
      db.insert(people).values({ fullName: 'B', source: 's', profileUrl: 'https://x.dev/a' }),
    ).rejects.toThrow()
    // Two rows with NULL profileUrl are allowed.
    await db.insert(people).values({ fullName: 'C', source: 's' })
    await db.insert(people).values({ fullName: 'D', source: 's' })
  })

  it('rejects duplicate (campaignId, personId) contacts', async () => {
    const db = await getTestDb()
    const [user] = await db.insert(users).values({ email: 'u@example.com' }).returning()
    const [campaign] = await db.insert(campaigns).values({ userId: user.id, name: 'c' }).returning()
    const [person] = await db.insert(people).values({ fullName: 'P', source: 'test' }).returning()
    await db.insert(campaignContacts).values({ campaignId: campaign.id, personId: person.id })
    await expect(
      db.insert(campaignContacts).values({ campaignId: campaign.id, personId: person.id }),
    ).rejects.toThrow()
  })

  it('rejects duplicate job idempotency keys', async () => {
    const db = await getTestDb()
    await db.insert(jobs).values({ type: 'followup.check', payload: {}, idempotencyKey: 'k1' })
    await expect(
      db.insert(jobs).values({ type: 'followup.check', payload: {}, idempotencyKey: 'k1' }),
    ).rejects.toThrow()
  })
})
