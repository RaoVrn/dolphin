import { and, eq, gt } from 'drizzle-orm'
import { createMiddleware } from 'hono/factory'

import { sessions, users } from '@dolphin/db'
import { unauthorized } from '@dolphin/shared'

import { sha256 } from '../lib/crypto.js'
import { getDb } from '../lib/db.js'
import type { AppVariables } from '../types.js'

/**
 * Bearer-token auth against the sessions table (token stored as SHA-256
 * hash). This is the authorization boundary for all /v1 routes; the auth
 * *provider* (passwords/OAuth — Better Auth, Auth.js, Clerk, ...) is a
 * pending product decision and only needs to issue session rows to plug in.
 */
export const requireAuth = createMiddleware<{ Variables: AppVariables }>(async (c, next) => {
  const header = c.req.header('authorization')
  const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : undefined
  if (!token) throw unauthorized()

  const db = getDb()
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      status: users.status,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date())))
    .limit(1)

  const user = rows[0]
  if (!user) throw unauthorized('invalid or expired session')
  if (user.status !== 'active') throw unauthorized('account is not active')

  c.set('user', { id: user.id, email: user.email, name: user.name })
  await next()
})
