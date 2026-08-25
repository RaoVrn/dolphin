import { describe, expect, it } from 'vitest'

import { api, authHeaders, createUser, getDb, insertPerson } from './helpers.js'

describe('activities API', () => {
  it("lists the caller's activity with type filtering and pagination", async () => {
    const db = await getDb()
    const { token } = await createUser(db, 'owner@example.com')

    await api('/v1/campaigns', {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ name: 'A' }),
    })
    await api('/v1/campaigns', {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ name: 'B' }),
    })

    const all = await (await api('/v1/activities', { headers: authHeaders(token) })).json()
    expect(all.total).toBe(2)
    expect(all.activities[0].action).toBe('campaign.created')

    const filtered = await (
      await api('/v1/activities?action=campaign.created&limit=1', { headers: authHeaders(token) })
    ).json()
    expect(filtered.total).toBe(2)
    expect(filtered.activities).toHaveLength(1)
  })

  it('is append-only — there is no endpoint to rewrite history', async () => {
    const db = await getDb()
    const { token } = await createUser(db, 'owner@example.com')
    await api('/v1/campaigns', {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ name: 'A' }),
    })

    // A write attempt to the activities collection must fail (404 — no such route).
    const res = await api('/v1/activities', {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ action: 'fake.history' }),
    })
    expect(res.status).toBe(404)
  })

  it("lists activity for one of the caller's campaigns", async () => {
    const db = await getDb()
    const { token } = await createUser(db, 'owner@example.com')
    const person = await insertPerson(db, 'P1', { company: 'Acme' })

    const campaign = await (
      await api('/v1/campaigns', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ name: 'C1', filters: { companies: ['Acme'] } }),
      })
    ).json()
    await api(`/v1/campaigns/${campaign.campaign.id}/people`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ personId: person.id }),
    })

    const res = await (
      await api(`/v1/campaigns/${campaign.campaign.id}/activities`, { headers: authHeaders(token) })
    ).json()
    expect(res.total).toBeGreaterThanOrEqual(2) // campaign.created + contact.added

    const other = await api(`/v1/campaigns/${campaign.campaign.id}/activities`, {
      headers: authHeaders('bogus'),
    })
    expect(other.status).toBe(401)
  })

  it('lists activity for a person (own actions + own campaigns)', async () => {
    const db = await getDb()
    const { token } = await createUser(db, 'owner@example.com')
    const person = await insertPerson(db, 'P1', { company: 'Acme' })

    const campaign = await (
      await api('/v1/campaigns', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ name: 'C1' }),
      })
    ).json()
    const added = await api(`/v1/campaigns/${campaign.campaign.id}/people`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ personId: person.id }),
    })
    const contact = (await added.json()).contact
    await api(`/v1/campaigns/${campaign.campaign.id}/people/${person.id}`, {
      method: 'PATCH',
      headers: authHeaders(token),
      body: JSON.stringify({ to: 'reviewed' }),
    })
    await api('/v1/messages', {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ contactId: contact.id, channel: 'email', body: 'hi' }),
    })

    const res = await (
      await api(`/v1/people/${person.id}/activities`, { headers: authHeaders(token) })
    ).json()
    // contact.added + contact.transitioned + message.created (all person-scoped)
    expect(res.total).toBe(3)
    expect(res.activities.map((a: { action: string }) => a.action).sort()).toEqual([
      'contact.added',
      'contact.transitioned',
      'message.created',
    ])
  })
})

describe('analytics API', () => {
  it('returns overview metrics derived from workflow data', async () => {
    const db = await getDb()
    const { token } = await createUser(db, 'owner@example.com')
    const person = await insertPerson(db, 'P1', { company: 'Acme' })

    const campaign = await (
      await api('/v1/campaigns', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ name: 'C1' }),
      })
    ).json()
    await api(`/v1/campaigns/${campaign.campaign.id}/people`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ personId: person.id }),
    })

    const res = await api('/v1/analytics/overview', { headers: authHeaders(token) })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.campaigns.draft).toBe(1)
    expect(body.peopleDiscovered).toBe(1)
    expect(body.contactsByStatus.discovered).toBe(1)
    expect(body.responseRate).toBeNull() // nothing contacted yet
    expect(body.activityLast30Days.length).toBeGreaterThan(0)
  })

  it('returns zeroed metrics for a user with no data', async () => {
    const db = await getDb()
    const { token } = await createUser(db, 'empty@example.com')

    const body = await (await api('/v1/analytics/overview', { headers: authHeaders(token) })).json()
    expect(body.campaigns.active).toBe(0)
    expect(body.peopleDiscovered).toBe(0)
    expect(body.responseRate).toBeNull()
  })

  it('computes response rate from replied/contacted', async () => {
    const db = await getDb()
    const { token } = await createUser(db, 'owner@example.com')
    const p1 = await insertPerson(db, 'P1', { company: 'Acme' })
    const p2 = await insertPerson(db, 'P2', { company: 'Acme' })

    const campaign = await (
      await api('/v1/campaigns', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ name: 'C1' }),
      })
    ).json()
    for (const p of [p1, p2]) {
      await api(`/v1/campaigns/${campaign.campaign.id}/people`, {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ personId: p.id }),
      })
    }
    // p1: discovered → reviewed → selected → contacted → connection_requested → connected → replied
    for (const to of [
      'reviewed',
      'selected',
      'contacted',
      'connection_requested',
      'connected',
      'replied',
    ]) {
      await api(`/v1/campaigns/${campaign.campaign.id}/people/${p1.id}`, {
        method: 'PATCH',
        headers: authHeaders(token),
        body: JSON.stringify({ to }),
      })
    }
    // p2: discovered → reviewed → selected → contacted
    for (const to of ['reviewed', 'selected', 'contacted']) {
      await api(`/v1/campaigns/${campaign.campaign.id}/people/${p2.id}`, {
        method: 'PATCH',
        headers: authHeaders(token),
        body: JSON.stringify({ to }),
      })
    }

    const body = await (await api('/v1/analytics/overview', { headers: authHeaders(token) })).json()
    expect(body.contactsByStatus.replied).toBe(1)
    expect(body.contactsByStatus.contacted).toBe(1)
    // 1 replied / 2 contacted (contacted + connection_requested + connected + replied for p1, contacted for p2)
    expect(body.responseRate).toBe(1 / 2)
  })

  it('returns per-campaign stats and 404 for other users', async () => {
    const db = await getDb()
    const { token } = await createUser(db, 'owner@example.com')
    const person = await insertPerson(db, 'P1', { company: 'Acme' })
    const campaign = await (
      await api('/v1/campaigns', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ name: 'C1' }),
      })
    ).json()
    await api(`/v1/campaigns/${campaign.campaign.id}/people`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ personId: person.id }),
    })

    const stats = await (
      await api(`/v1/analytics/campaigns/${campaign.campaign.id}`, { headers: authHeaders(token) })
    ).json()
    expect(stats.peopleDiscovered).toBe(1)
    expect(stats.activityByType.length).toBeGreaterThan(0)

    const { token: otherToken } = await createUser(db, 'other@example.com')
    const forbidden = await api(`/v1/analytics/campaigns/${campaign.campaign.id}`, {
      headers: authHeaders(otherToken),
    })
    expect(forbidden.status).toBe(404)
  })
})
