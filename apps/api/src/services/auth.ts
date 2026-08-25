import type { Context } from 'hono'

import { unauthorized } from '@dolphin/shared'

import type { AppVariables, AuthUser } from '../types.js'

/**
 * Authentication abstraction.
 *
 * The auth *provider* (passwords/OAuth) is a pending product decision;
 * `requireAuth` middleware (sessions table, bearer token → SHA-256) is the
 * current boundary. Development sessions are issued by `npm run db:seed`
 * (dev-only, clearly documented). When a provider is selected, it only
 * needs to issue session rows to plug in behind these functions.
 */

/** The authenticated user for the current request (set by requireAuth). */
export function getCurrentUser(c: Context<{ Variables: AppVariables }>): AuthUser {
  return c.get('user')
}

/** Throws 401 when the request is unauthenticated. */
export function requireAuthenticatedUser(c: Context<{ Variables: AppVariables }>): AuthUser {
  const user = c.get('user')
  if (!user) throw unauthorized()
  return user
}

/**
 * Authorization guard: throws 404 (never 403, to avoid leaking existence)
 * when the resource's owner does not match the authenticated user.
 */
export function requireUserAccess(
  c: Context<{ Variables: AppVariables }>,
  ownerUserId: string,
): void {
  const user = requireAuthenticatedUser(c)
  if (user.id !== ownerUserId) {
    throw unauthorized('resource not found')
  }
}
