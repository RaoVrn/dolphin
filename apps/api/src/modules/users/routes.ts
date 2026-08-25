import { eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'

import { userPreferences, userProfiles, users } from '@dolphin/db'
import { AUDIT_ACTIONS, notFound } from '@dolphin/shared'

import { writeAudit } from '../../lib/audit.js'
import { getDb } from '../../lib/db.js'
import { validate } from '../../lib/validate.js'
import { requireAuth } from '../../middleware/auth.js'
import type { AppVariables } from '../../types.js'

const updateProfileSchema = z
  .object({
    name: z.string().min(1).max(200),
    headline: z.string().max(300).nullable(),
    currentCompany: z.string().max(300).nullable(),
    currentTitle: z.string().max(300).nullable(),
    location: z.string().max(300).nullable(),
    bio: z.string().max(5000).nullable(),
    avatarUrl: z.url().nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'at least one field is required' })

const updatePreferencesSchema = z.object({
  preferences: z.record(z.string(), z.unknown()),
})

const updateOnboardingSchema = z.object({
  step: z.string().min(1).max(100),
  completed: z.boolean().default(false),
})

export const usersRoutes = new Hono<{ Variables: AppVariables }>()
  .use(requireAuth)

  .get('/me', async (c) => {
    const db = getDb()
    const userId = c.get('user').id

    const rows = await db
      .select({ user: users, profile: userProfiles, preferences: userPreferences })
      .from(users)
      .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
      .leftJoin(userPreferences, eq(userPreferences.userId, users.id))
      .where(eq(users.id, userId))
      .limit(1)

    const row = rows[0]
    if (!row) throw notFound('user not found')

    const { passwordHash: _passwordHash, ...safeUser } = row.user
    return c.json({
      user: safeUser,
      profile: row.profile ?? null,
      preferences: row.preferences?.preferences ?? {},
    })
  })

  .patch('/me/profile', validate('json', updateProfileSchema), async (c) => {
    const db = getDb()
    const userId = c.get('user').id
    const { name, ...profile } = c.req.valid('json')

    if (name !== undefined) {
      await db.update(users).set({ name, updatedAt: new Date() }).where(eq(users.id, userId))
    }
    if (Object.keys(profile).length > 0) {
      await db
        .insert(userProfiles)
        .values({ userId, ...profile })
        .onConflictDoUpdate({
          target: userProfiles.userId,
          set: { ...profile, updatedAt: new Date() },
        })
    }

    await writeAudit(db, c.get('logger'), {
      actorUserId: userId,
      action: AUDIT_ACTIONS.userUpdated,
      entityType: 'user',
      entityId: userId,
      data: { fields: Object.keys(c.req.valid('json')) },
    })
    return c.json({ ok: true })
  })

  .patch('/me/preferences', validate('json', updatePreferencesSchema), async (c) => {
    const db = getDb()
    const userId = c.get('user').id
    const { preferences } = c.req.valid('json')

    await db
      .insert(userPreferences)
      .values({ userId, preferences })
      .onConflictDoUpdate({
        target: userPreferences.userId,
        set: { preferences, updatedAt: new Date() },
      })

    await writeAudit(db, c.get('logger'), {
      actorUserId: userId,
      action: AUDIT_ACTIONS.preferencesUpdated,
      entityType: 'user',
      entityId: userId,
      data: { keys: Object.keys(preferences) },
    })
    return c.json({ ok: true })
  })

  .patch('/me/onboarding', validate('json', updateOnboardingSchema), async (c) => {
    const db = getDb()
    const userId = c.get('user').id
    const { step, completed } = c.req.valid('json')

    await db
      .update(users)
      .set({
        onboardingStep: step,
        onboardingCompletedAt: completed ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))

    await writeAudit(db, c.get('logger'), {
      actorUserId: userId,
      action: AUDIT_ACTIONS.onboardingUpdated,
      entityType: 'user',
      entityId: userId,
      data: { step, completed },
    })
    return c.json({ ok: true })
  })
