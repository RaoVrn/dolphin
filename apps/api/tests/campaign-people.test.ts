import { describe, expect, it } from 'vitest'

import { api, authHeaders, createUser, getDb, insertPerson } from './helpers.js'

async function seedCampaignWithPerson() {
  const db = await getDb()
  const { token } = await createUser(db, 'owner@example.com')
  const person = await insertPerson(db, 'Ananya Iyer', {
    company: 'Samsung Research India',
    title: 'Software Engineer',
    location: 'Bengaluru, India',
    technologies: ['Python'],
  })
  const campaign = await (
    await api('/v1/campaigns', {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({
        name: 'Samsung Engineers',
        filters: { companies: ['Samsung'], technologies: ['Python'] },
      }),
    })
  ).json()
  return { db, token, person, campaign: campaign.campaign }
}

describe('campaign ↔ people API', () => {
  it('adds a person to a campaign (201, discovered + initial event)', async () => {
    const { token, person, campaign } = await seedCampaignWithPerson()

    const res = await api(`/v1/campaigns/${campaign.id}/people`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ personId: person.id }),
    })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.contact.status).toBe('discovered')
    expect(body.contact.personId).toBe(person.id)
  })

  it('rejects adding the same person twice (409)', async () => {
    const { token, person, campaign } = await seedCampaignWithPerson()
    await api(`/v1/campaigns/${campaign.id}/people`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ personId: person.id }),
    })
    const res = await api(`/v1/campaigns/${campaign.id}/people`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ personId: person.id }),
    })
    expect(res.status).toBe(409)
  })

  it('lists campaign people with the derived match summary', async () => {
    const { token, person, campaign } = await seedCampaignWithPerson()
    await api(`/v1/campaigns/${campaign.id}/people`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ personId: person.id, relevanceScore: 0.9 }),
    })

    const res = await api(`/v1/campaigns/${campaign.id}/people`, { headers: authHeaders(token) })
    const body = await res.json()
    expect(body.total).toBe(1)
    expect(body.contacts[0].matchSummary.matched).toContain('companies')
    expect(body.contacts[0].matchSummary.reasons).toContain('Samsung Research India')
  })

  it('transitions workflow state (validated) and records events', async () => {
    const { token, person, campaign } = await seedCampaignWithPerson()
    await api(`/v1/campaigns/${campaign.id}/people`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ personId: person.id }),
    })

    const res = await api(`/v1/campaigns/${campaign.id}/people/${person.id}`, {
      method: 'PATCH',
      headers: authHeaders(token),
      body: JSON.stringify({ to: 'reviewed', reason: 'good match' }),
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.contact.status).toBe('reviewed')

    const detail = await (
      await api(`/v1/contacts/${body.contact.id}`, { headers: authHeaders(token) })
    ).json()
    expect(detail.events).toHaveLength(2) // discovered + reviewed
    expect(detail.events[0].toStatus).toBe('reviewed')
  })

  it('rejects invalid transitions (409)', async () => {
    const { token, person, campaign } = await seedCampaignWithPerson()
    await api(`/v1/campaigns/${campaign.id}/people`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ personId: person.id }),
    })

    const res = await api(`/v1/campaigns/${campaign.id}/people/${person.id}`, {
      method: 'PATCH',
      headers: authHeaders(token),
      body: JSON.stringify({ to: 'connected' }), // discovered → connected is not allowed
    })
    expect(res.status).toBe(409)
  })

  it('updates notes/relevance without changing state', async () => {
    const { token, person, campaign } = await seedCampaignWithPerson()
    await api(`/v1/campaigns/${campaign.id}/people`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ personId: person.id }),
    })

    const res = await api(`/v1/campaigns/${campaign.id}/people/${person.id}`, {
      method: 'PATCH',
      headers: authHeaders(token),
      body: JSON.stringify({ notes: 'follow up next week', relevanceScore: 0.95 }),
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.contact.notes).toBe('follow up next week')
    expect(body.contact.status).toBe('discovered') // unchanged
  })

  it('removes a person from a campaign (204)', async () => {
    const { token, person, campaign } = await seedCampaignWithPerson()
    await api(`/v1/campaigns/${campaign.id}/people`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ personId: person.id }),
    })

    const res = await api(`/v1/campaigns/${campaign.id}/people/${person.id}`, {
      method: 'DELETE',
      headers: authHeaders(token),
    })
    expect(res.status).toBe(204)

    const list = await (
      await api(`/v1/campaigns/${campaign.id}/people`, { headers: authHeaders(token) })
    ).json()
    expect(list.total).toBe(0)
  })

  it("rejects access to another user's campaign people (404)", async () => {
    const { token: ownerToken, person, campaign } = await seedCampaignWithPerson()
    await api(`/v1/campaigns/${campaign.id}/people`, {
      method: 'POST',
      headers: authHeaders(ownerToken),
      body: JSON.stringify({ personId: person.id }),
    })
    const db = await getDb()
    const { token: otherToken } = await createUser(db, 'other@example.com')

    const list = await api(`/v1/campaigns/${campaign.id}/people`, {
      headers: authHeaders(otherToken),
    })
    expect(list.status).toBe(404)

    const patch = await api(`/v1/campaigns/${campaign.id}/people/${person.id}`, {
      method: 'PATCH',
      headers: authHeaders(otherToken),
      body: JSON.stringify({ to: 'reviewed' }),
    })
    expect(patch.status).toBe(404)
  })
})
