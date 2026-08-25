import { describe, expect, it } from 'vitest'

import { api, authHeaders, createUser, getDb, insertPerson } from './helpers.js'

async function seedUser() {
  const db = await getDb()
  const { id, token } = await createUser(db, 'owner@example.com')
  return { db, id, token }
}

describe('campaigns API', () => {
  it('creates a campaign (201, defaults to draft)', async () => {
    const { token } = await seedUser()
    const res = await api('/v1/campaigns', {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({
        name: 'Python Engineers at Samsung',
        description: 'Find engineers for networking',
        filters: {
          companies: ['Samsung'],
          titles: ['Software Engineer'],
          technologies: ['Python'],
        },
      }),
    })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.campaign.name).toBe('Python Engineers at Samsung')
    expect(body.campaign.status).toBe('draft')
    expect(body.campaign.filters.companies).toEqual(['Samsung'])
  })

  it('rejects invalid campaign input (400 with issues)', async () => {
    const { token } = await seedUser()
    const res = await api('/v1/campaigns', {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ name: '', filters: { unknownKey: true } }),
    })
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.code).toBe('BAD_REQUEST')
    expect(body.error.details).toBeDefined()
  })

  it('lists campaigns with pagination metadata', async () => {
    const { token } = await seedUser()
    for (const name of ['Campaign A', 'Campaign B', 'Campaign C']) {
      await api('/v1/campaigns', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ name }),
      })
    }
    const res = await api('/v1/campaigns?limit=2&offset=1', { headers: authHeaders(token) })
    const body = await res.json()
    expect(body.campaigns).toHaveLength(2)
    expect(body.total).toBe(3)
    expect(body.limit).toBe(2)
  })

  it('filters campaigns by status and name search', async () => {
    const { token } = await seedUser()
    await api('/v1/campaigns', {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ name: 'Samsung Python' }),
    })
    await api('/v1/campaigns', {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ name: 'Google AI' }),
    })

    const byName = await api('/v1/campaigns?search=samsung', { headers: authHeaders(token) })
    expect((await byName.json()).total).toBe(1)

    const byStatus = await api('/v1/campaigns?status=draft', { headers: authHeaders(token) })
    expect((await byStatus.json()).total).toBe(2)
  })

  it('gets a campaign by id', async () => {
    const { token } = await seedUser()
    const created = await (
      await api('/v1/campaigns', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ name: 'Mine' }),
      })
    ).json()

    const res = await api(`/v1/campaigns/${created.campaign.id}`, { headers: authHeaders(token) })
    expect(res.status).toBe(200)
    expect((await res.json()).campaign.name).toBe('Mine')
  })

  it('updates campaign fields', async () => {
    const { token } = await seedUser()
    const created = await (
      await api('/v1/campaigns', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ name: 'Old' }),
      })
    ).json()

    const res = await api(`/v1/campaigns/${created.campaign.id}`, {
      method: 'PATCH',
      headers: authHeaders(token),
      body: JSON.stringify({ name: 'New', description: 'updated' }),
    })
    expect(res.status).toBe(200)
    expect((await res.json()).campaign.name).toBe('New')
  })

  it('enforces the campaign lifecycle (invalid transition → 409)', async () => {
    const { token } = await seedUser()
    const created = await (
      await api('/v1/campaigns', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ name: 'Lifecycle' }),
      })
    ).json()

    // draft → completed is not allowed
    const bad = await api(`/v1/campaigns/${created.campaign.id}`, {
      method: 'PATCH',
      headers: authHeaders(token),
      body: JSON.stringify({ status: 'completed' }),
    })
    expect(bad.status).toBe(409)

    // draft → active is allowed (enqueues campaign processing)
    const good = await api(`/v1/campaigns/${created.campaign.id}`, {
      method: 'PATCH',
      headers: authHeaders(token),
      body: JSON.stringify({ status: 'active' }),
    })
    expect(good.status).toBe(200)
    const body = await good.json()
    expect(body.campaign.status).toBe('active')
    expect(body.job).toBeDefined()

    // active → completed is allowed
    const done = await api(`/v1/campaigns/${created.campaign.id}`, {
      method: 'PATCH',
      headers: authHeaders(token),
      body: JSON.stringify({ status: 'completed' }),
    })
    expect((await done.json()).campaign.status).toBe('completed')

    // completed → active is NOT allowed
    const reverted = await api(`/v1/campaigns/${created.campaign.id}`, {
      method: 'PATCH',
      headers: authHeaders(token),
      body: JSON.stringify({ status: 'active' }),
    })
    expect(reverted.status).toBe(409)
  })

  it('archives via DELETE (204 + archived status)', async () => {
    const { token } = await seedUser()
    const created = await (
      await api('/v1/campaigns', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ name: 'Doomed' }),
      })
    ).json()

    const res = await api(`/v1/campaigns/${created.campaign.id}`, {
      method: 'DELETE',
      headers: authHeaders(token),
    })
    expect(res.status).toBe(204)

    const fetched = await (
      await api(`/v1/campaigns/${created.campaign.id}`, { headers: authHeaders(token) })
    ).json()
    expect(fetched.campaign.status).toBe('archived')
  })

  it("returns 404 for another user's campaign (no existence leak)", async () => {
    const { token: ownerToken } = await seedUser()
    const db = await getDb()
    const { token: otherToken } = await createUser(db, 'other@example.com')

    const created = await (
      await api('/v1/campaigns', {
        method: 'POST',
        headers: authHeaders(ownerToken),
        body: JSON.stringify({ name: 'Private' }),
      })
    ).json()

    const res = await api(`/v1/campaigns/${created.campaign.id}`, {
      headers: authHeaders(otherToken),
    })
    expect(res.status).toBe(404)

    const patch = await api(`/v1/campaigns/${created.campaign.id}`, {
      method: 'PATCH',
      headers: authHeaders(otherToken),
      body: JSON.stringify({ status: 'active' }),
    })
    expect(patch.status).toBe(404)
  })
})

describe('people API', () => {
  it('lists people with filters and pagination', async () => {
    const db = await getDb()
    const { token } = await createUser(db, 'people@example.com')

    await insertPerson(db, 'Ananya Iyer', {
      company: 'Samsung Research India',
      title: 'Software Engineer',
      location: 'Bengaluru, India',
      technologies: ['Python', 'Go'],
    })
    await insertPerson(db, 'Rohan Mehta', {
      company: 'Google',
      title: 'Research Engineer',
      location: 'London, UK',
      technologies: ['Python'],
    })
    await insertPerson(db, 'Kavya Nair', {
      company: 'Microsoft',
      title: 'SDE',
      location: 'Hyderabad, India',
      technologies: ['C++'],
    })

    const all = await (await api('/v1/people', { headers: authHeaders(token) })).json()
    expect(all.total).toBe(3)

    const byCompany = await (
      await api('/v1/people?company=Google', { headers: authHeaders(token) })
    ).json()
    expect(byCompany.total).toBe(1)
    expect(byCompany.people[0].fullName).toBe('Rohan Mehta')

    const byTech = await (
      await api('/v1/people?technology=Python', { headers: authHeaders(token) })
    ).json()
    expect(byTech.total).toBe(2)

    const byLocation = await (
      await api('/v1/people?location=India', { headers: authHeaders(token) })
    ).json()
    expect(byLocation.total).toBe(2)

    const bySearch = await (
      await api('/v1/people?search=Kavya', { headers: authHeaders(token) })
    ).json()
    expect(bySearch.total).toBe(1)

    const paged = await (
      await api('/v1/people?limit=1&offset=1', { headers: authHeaders(token) })
    ).json()
    expect(paged.people).toHaveLength(1)
    expect(paged.total).toBe(3)
  })

  it('gets a person by id', async () => {
    const db = await getDb()
    const { token } = await createUser(db, 'people@example.com')
    const person = await insertPerson(db, 'Solo Person', { title: 'Engineer' })

    const res = await api(`/v1/people/${person.id}`, { headers: authHeaders(token) })
    expect(res.status).toBe(200)
    expect((await res.json()).person.fullName).toBe('Solo Person')
  })

  it('requires authentication', async () => {
    const res = await api('/v1/people')
    expect(res.status).toBe(401)
  })

  it('enforces the maximum page size', async () => {
    const db = await getDb()
    const { token } = await createUser(db, 'people@example.com')
    const res = await api('/v1/people?limit=500', { headers: authHeaders(token) })
    expect(res.status).toBe(400)
  })
})
