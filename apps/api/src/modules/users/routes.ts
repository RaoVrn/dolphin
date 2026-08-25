import { eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'

import { userPreferences, userProfiles, users } from '@dolphin/db'
import { AUDIT_ACTIONS } from '@dolphin/shared'

import { writeAudit } from '../../lib/audit.js'
import { getDb } from '../../lib/db.js'
import { validate } from '../../lib/validate.js'
import { requireAuth } from '../../middleware/auth.js'
import { requireAuthenticatedUser } from '../../services/auth.js'
import type { AppVariables } from '../../types.js'

const updateAccountSchema = z
  .object({
    name: z.string().min(1).max(200),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'at least one field is required' })

const updateProfileSchema = z
  .object({
    headline: z.string().max(300).nullable(),
    currentCompany: z.string().max(300).nullable(),
    currentTitle: z.string().max(300).nullable(),
    location: z.string().max(300).nullable(),
    avatarUrl: z.url().nullable(),
    bio: z.string().max(5000).nullable(),
    yearsOfExperience: z.number().int().min(0).max(80).nullable(),
    skills: z.array(z.string().min(1).max(100)).max(100),
    networkingGoals: z.string().max(5000).nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'at least one field is required' })

/**
 * Structured preferences. Known keys are validated; unknown keys pass
 * through so new preferences ship without an API change.
 */
const preferencesSchema = z
  .object({
    targetRoles: z.array(z.string().min(1).max(200)).max(50),
    targetCompanies: z.array(z.string().min(1).max(200)).max(50),
    targetTechnologies: z.array(z.string().min(1).max(100)).max(100),
    targetLocations: z.array(z.string().min(1).max(200)).max(50),
    tone: z.enum(['professional', 'casual', 'friendly']),
    maxMessageLength: z.number().int().min(50).max(5000),
  })
  .partial()
  .passthrough()

const updatePreferencesSchema = z.object({
  preferences: preferencesSchema,
})

const updateOnboardingSchema = z.object({
  step: z.string().min(1).max(100),
  completed: z.boolean().default(false),
})

export const usersRoutes = new Hono<{ Variables: AppVariables }>()
  .use(requireAuth)

  /** Account + profile + preferences. */
  .get('/me', async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)

    const rows = await db
      .select({ user: users, profile: userProfiles, preferences: userPreferences })
      .from(users)
      .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
      .leftJoin(userPreferences, eq(userPreferences.userId, users.id))
      .where(eq(users.id, user.id))
      .limit(1)
    const row = rows[0]
    if (!row) throw new Error('user missing')

    const { passwordHash: _passwordHash, ...safeUser } = row.user
    return c.json({
      user: safeUser,
      profile: row.profile ?? null,
      preferences: row.preferences?.preferences ?? {},
    })
  })

  /** Update account-level fields (name). Identity/ownership fields are never client-modifiable. */
  .patch('/me', validate('json', updateAccountSchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const { name } = c.req.valid('json')

    const rows = await db
      .update(users)
      .set({ name, updatedAt: new Date() })
      .where(eq(users.id, user.id))
      .returning({ id: users.id, email: users.email, name: users.name })

    await writeAudit(db, {
      actorUserId: user.id,
      action: AUDIT_ACTIONS.userUpdated,
      entityType: 'user',
      entityId: user.id,
      data: { fields: ['name'] },
    })
    return c.json({ user: rows[0]! })
  })

  .get('/me/profile', async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const rows = await db
      .select()
      .from(userProfiles)
      .where(eq(userProfiles.userId, user.id))
      .limit(1)
    return c.json({ profile: rows[0] ?? null })
  })

  .patch('/me/profile', validate('json', updateProfileSchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const profile = c.req.valid('json')

    const rows = await db
      .insert(userProfiles)
      .values({ userId: user.id, ...profile })
      .onConflictDoUpdate({
        target: userProfiles.userId,
        set: { ...profile, updatedAt: new Date() },
      })
      .returning()

    await writeAudit(db, {
      actorUserId: user.id,
      action: AUDIT_ACTIONS.userUpdated,
      entityType: 'user',
      entityId: user.id,
      data: { fields: Object.keys(profile) },
    })
    return c.json({ profile: rows[0]! })
  })

  .get('/me/preferences', async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const rows = await db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, user.id))
      .limit(1)
    return c.json({ preferences: rows[0]?.preferences ?? {} })
  })

  .patch('/me/preferences', validate('json', updatePreferencesSchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const { preferences } = c.req.valid('json')

    const rows = await db
      .insert(userPreferences)
      .values({ userId: user.id, preferences })
      .onConflictDoUpdate({
        target: userPreferences.userId,
        set: { preferences, updatedAt: new Date() },
      })
      .returning()

    await writeAudit(db, {
      actorUserId: user.id,
      action: AUDIT_ACTIONS.preferencesUpdated,
      entityType: 'user',
      entityId: user.id,
      data: { keys: Object.keys(preferences) },
    })
    return c.json({ preferences: rows[0]!.preferences })
  })

  .patch('/me/onboarding', validate('json', updateOnboardingSchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const { step, completed } = c.req.valid('json')

    await db
      .update(users)
      .set({
        onboardingStep: step,
        onboardingCompletedAt: completed ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id))

    await writeAudit(db, {
      actorUserId: user.id,
      action: AUDIT_ACTIONS.onboardingUpdated,
      entityType: 'user',
      entityId: user.id,
      data: { step, completed },
    })
    return c.json({ ok: true })
  })
