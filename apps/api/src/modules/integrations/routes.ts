import { and, desc, eq } from 'drizzle-orm'
import { Hono } from 'hono'

import { integrations } from '@dolphin/db'
import { IntegrationRegistry, StubPeopleDataSource } from '@dolphin/integrations'
import { AUDIT_ACTIONS, createIntegrationSchema, notFound } from '@dolphin/shared'

import { writeAudit } from '../../lib/audit.js'
import { encryptSecret } from '../../lib/crypto.js'
import { getDb } from '../../lib/db.js'
import { validate } from '../../lib/validate.js'
import { requireAuth } from '../../middleware/auth.js'
import type { AppVariables } from '../../types.js'

/** Registered data sources (real compliant providers register alongside the stub). */
const registry = new IntegrationRegistry().register(new StubPeopleDataSource())

/** Never return credentials — only connection metadata. */
function sanitize(row: typeof integrations.$inferSelect) {
  return {
    id: row.id,
    provider: row.provider,
    status: row.status,
    scopes: row.scopes,
    metadata: row.metadata,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export const integrationsRoutes = new Hono<{ Variables: AppVariables }>()
  .use(requireAuth)

  /** Available (registered) data sources and their capabilities. */
  .get('/integrations/providers', (c) => {
    return c.json({
      providers: registry.list().map((s) => ({ name: s.name, capabilities: s.capabilities() })),
    })
  })

  .get('/integrations', async (c) => {
    const db = getDb()
    const rows = await db
      .select()
      .from(integrations)
      .where(eq(integrations.userId, c.get('user').id))
      .orderBy(desc(integrations.createdAt))
    return c.json({ integrations: rows.map(sanitize) })
  })

  /**
   * Connect an integration. Credentials are AES-256-GCM encrypted before
   * storage and are never returned or logged. One connection per provider
   * per user (reconnect = replace).
   */
  .post('/integrations', validate('json', createIntegrationSchema), async (c) => {
    const db = getDb()
    const userId = c.get('user').id
    const { provider, credentials, scopes } = c.req.valid('json')

    const encryptedCredentials = encryptSecret(JSON.stringify(credentials))

    const rows = await db
      .insert(integrations)
      .values({ userId, provider, encryptedCredentials, scopes: scopes ?? [] })
      .onConflictDoUpdate({
        target: [integrations.userId, integrations.provider],
        set: {
          encryptedCredentials,
          scopes: scopes ?? [],
          status: 'active',
          updatedAt: new Date(),
        },
      })
      .returning()

    await writeAudit(db, c.get('logger'), {
      actorUserId: userId,
      action: AUDIT_ACTIONS.integrationConnected,
      entityType: 'integration',
      entityId: rows[0]!.id,
      data: { provider, scopes: scopes ?? [] }, // credentials deliberately excluded
    })

    return c.json({ integration: sanitize(rows[0]!) }, 201)
  })

  /** Revoke an integration — wipes the stored credentials. */
  .delete('/integrations/:id', async (c) => {
    const db = getDb()
    const userId = c.get('user').id
    const id = c.req.param('id')

    const rows = await db
      .update(integrations)
      .set({ status: 'revoked', encryptedCredentials: null, updatedAt: new Date() })
      .where(and(eq(integrations.id, id), eq(integrations.userId, userId)))
      .returning()
    if (!rows[0]) throw notFound('integration not found')

    await writeAudit(db, c.get('logger'), {
      actorUserId: userId,
      action: AUDIT_ACTIONS.integrationRevoked,
      entityType: 'integration',
      entityId: id,
      data: { provider: rows[0].provider },
    })

    return c.json({ integration: sanitize(rows[0]) })
  })
