import { describe, expect, it } from 'vitest'

import { api, authHeaders, createUser, getDb, insertPerson } from './helpers.js'

async function seedContact() {
  const db = await getDb()
  const { token } = await createUser(db, 'owner@example.com')
  const person = await insertPerson(db, 'Ananya Iyer', {
    title: 'Software Engineer',
    technologies: ['Python'],
  })
  const campaign = await (
    await api('/v1/campaigns', {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ name: 'Samsung Engineers' }),
    })
  ).json()
  const contact = await (
    await api(`/v1/campaigns/${campaign.campaign.id}/people`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ personId: person.id }),
    })
  ).json()
  return { db, token, person, campaign: campaign.campaign, contact: contact.contact }
}

describe('messages API', () => {
  it('creates a manual message as a draft (201)', async () => {
    const { token, contact } = await seedContact()
    const res = await api('/v1/messages', {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({
        contactId: contact.id,
        channel: 'email',
        subject: 'Hello',
        body: 'Hi there!',
      }),
    })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.message.status).toBe('draft')
    expect(body.message.generatedBy).toBe('user')
  })

  it('lists and gets messages scoped to the caller', async () => {
    const { token, contact } = await seedContact()
    const created = await (
      await api('/v1/messages', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ contactId: contact.id, channel: 'inmail', body: 'Body text' }),
      })
    ).json()

    const list = await (
      await api('/v1/messages?contactId=' + contact.id, { headers: authHeaders(token) })
    ).json()
    expect(list.total).toBe(1)

    const one = await api(`/v1/messages/${created.message.id}`, { headers: authHeaders(token) })
    expect(one.status).toBe(200)
  })

  it('rejects messages for contacts the user does not own (404)', async () => {
    const { contact } = await seedContact()
    const db = await getDb()
    const { token: otherToken } = await createUser(db, 'other@example.com')

    const res = await api('/v1/messages', {
      method: 'POST',
      headers: authHeaders(otherToken),
      body: JSON.stringify({ contactId: contact.id, channel: 'email', body: 'nope' }),
    })
    expect(res.status).toBe(404)
  })

  it('validates message input (400)', async () => {
    const { token } = await seedContact()
    const res = await api('/v1/messages', {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ contactId: 'not-a-uuid', channel: 'email', body: '' }),
    })
    expect(res.status).toBe(400)
  })

  it('moves a draft to ready; generation never auto-sends', async () => {
    const { token, contact } = await seedContact()
    const created = await (
      await api('/v1/messages', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ contactId: contact.id, channel: 'connection_note', body: 'Hi!' }),
      })
    ).json()

    const res = await api(`/v1/messages/${created.message.id}`, {
      method: 'PATCH',
      headers: authHeaders(token),
      body: JSON.stringify({ status: 'ready' }),
    })
    expect((await res.json()).message.status).toBe('ready')

    const generate = await api('/v1/messages/generate', {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ contactId: contact.id, channel: 'connection_note' }),
    })
    expect(generate.status).toBe(201)
    const generated = await generate.json()
    expect(generated.message.status).toBe('draft')
    expect(generated.message.provider).toBe('stub')
    expect(generated.message.model).toBeDefined()
    expect(generated.message.body.length).toBeGreaterThan(0)
  })

  it('discards a message softly, deletes hard, and audits both', async () => {
    const { token, contact } = await seedContact()
    const created = await (
      await api('/v1/messages', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ contactId: contact.id, channel: 'email', body: 'x' }),
      })
    ).json()

    const discard = await api(`/v1/messages/${created.message.id}`, {
      method: 'PATCH',
      headers: authHeaders(token),
      body: JSON.stringify({ status: 'discarded' }),
    })
    expect((await discard.json()).message.status).toBe('discarded')

    const second = await (
      await api('/v1/messages', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ contactId: contact.id, channel: 'email', body: 'y' }),
      })
    ).json()
    const del = await api(`/v1/messages/${second.message.id}`, {
      method: 'DELETE',
      headers: authHeaders(token),
    })
    expect(del.status).toBe(204)
    const gone = await api(`/v1/messages/${second.message.id}`, { headers: authHeaders(token) })
    expect(gone.status).toBe(404)

    const activities = await (
      await api('/v1/activities?action=message.created', { headers: authHeaders(token) })
    ).json()
    expect(activities.total).toBe(2)
  })

  it('does not allow modifying messages of another user (404)', async () => {
    const { token, contact } = await seedContact()
    const created = await (
      await api('/v1/messages', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ contactId: contact.id, channel: 'email', body: 'mine' }),
      })
    ).json()
    const db = await getDb()
    const { token: otherToken } = await createUser(db, 'other@example.com')

    const res = await api(`/v1/messages/${created.message.id}`, {
      method: 'PATCH',
      headers: authHeaders(otherToken),
      body: JSON.stringify({ status: 'ready' }),
    })
    expect(res.status).toBe(404)
  })
})
