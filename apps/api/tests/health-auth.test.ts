import { createHash } from 'node:crypto'

import { sessions, users } from '@dolphin/db'
import { describe, expect, it } from 'vitest'

import { api, createUser, getDb } from './helpers.js'

describe('health', () => {
  it('GET /health reports the process is alive', async () => {
    const res = await api('/health')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe('ok')
    expect(body.service).toBe('dolphin-api')
  })

  it('GET /health/db verifies database connectivity', async () => {
    const res = await api('/health/db')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.database).toBe('reachable')
  })

  it('does not leak connection details from health endpoints', async () => {
    const res = await api('/health/db')
    const text = await res.text()
    expect(text).not.toMatch(/postgres|DATABASE_URL|password/i)
  })

  it('returns the standard 404 shape for unknown routes', async () => {
    const res = await api('/nope')
    expect(res.status).toBe(404)
    const body = await res.json()
    expect(body.error.code).toBe('NOT_FOUND')
  })
})

describe('authentication', () => {
  it('rejects unauthenticated requests with 401', async () => {
    const res = await api('/v1/me')
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.error.code).toBe('UNAUTHORIZED')
  })

  it('rejects an invalid token with 401', async () => {
    const res = await api('/v1/me', { headers: { Authorization: 'Bearer not-a-real-token' } })
    expect(res.status).toBe(401)
  })

  it('accepts a valid session token', async () => {
    const db = await getDb()
    const { token } = await createUser(db, 'me@example.com')

    const res = await api('/v1/me', { headers: { Authorization: `Bearer ${token}` } })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.user.email).toBe('me@example.com')
    // password hash must never be exposed
    expect(JSON.stringify(body)).not.toMatch(/password|hash/i)
  })

  it('rejects expired sessions', async () => {
    const db = await getDb()
    const token = 'expired-token'
    const [user] = await db.insert(users).values({ email: 'expired@example.com' }).returning()
    await db.insert(sessions).values({
      userId: user.id,
      tokenHash: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() - 1000),
    })

    const res = await api('/v1/me', { headers: { Authorization: `Bearer ${token}` } })
    expect(res.status).toBe(401)
  })
})
