import { and, desc, eq } from 'drizzle-orm'

import { integrations, type Database } from '@dolphin/db'
import { IntegrationRegistry, StubPeopleDataSource } from '@dolphin/integrations'
import { AUDIT_ACTIONS, badRequest, notFound } from '@dolphin/shared'

import { writeAudit } from '../lib/audit.js'
import { decryptSecret, encryptSecret } from '../lib/crypto.js'

/**
 * Registered data sources (real compliant providers register alongside the
 * stub — official APIs / user-authorized OAuth only).
 */
export const integrationRegistry = new IntegrationRegistry().register(new StubPeopleDataSource())

export type IntegrationState = 'available' | 'connected' | 'disconnected' | 'error'

/** Never return credentials — only connection metadata. */
function sanitize(row: typeof integrations.$inferSelect) {
  return {
    id: row.id,
    provider: row.provider,
    status: row.status,
    scopes: row.scopes,
    metadata: row.metadata,
    connectedAt: row.createdAt,
    disconnectedAt: row.disconnectedAt,
  }
}

export const integrationService = {
  availableProviders() {
    return integrationRegistry.list().map((s) => ({
      name: s.name,
      capabilities: s.capabilities(),
    }))
  },

  async list(db: Database, userId: string) {
    const rows = await db
      .select()
      .from(integrations)
      .where(eq(integrations.userId, userId))
      .orderBy(desc(integrations.createdAt))
    return rows.map(sanitize)
  },

  /** State machine: available | connected | disconnected | error. */
  async getState(db: Database, userId: string, provider: string) {
    const known = integrationRegistry.list().some((s) => s.name === provider)
    if (!known) throw badRequest(`unknown provider "${provider}"`)

    const rows = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.userId, userId), eq(integrations.provider, provider)))
      .limit(1)
    const row = rows[0]

    const state: IntegrationState = !row
      ? 'available'
      : row.status === 'active'
        ? 'connected'
        : row.status === 'revoked'
          ? 'disconnected'
          : 'error'
    return { provider, state, ...(row ? sanitize(row) : {}) }
  },

  /** Connect (or reconnect) a provider. Credentials encrypted at rest, never returned or logged. */
  async connect(
    db: Database,
    userId: string,
    provider: string,
    input: {
      credentials: Record<string, string>
      scopes?: string[]
    },
  ) {
    const known = integrationRegistry.list().some((s) => s.name === provider)
    if (!known) throw badRequest(`unknown provider "${provider}"`)

    const encryptedCredentials = encryptSecret(JSON.stringify(input.credentials))

    const rows = await db
      .insert(integrations)
      .values({
        userId,
        provider,
        encryptedCredentials,
        scopes: input.scopes ?? [],
        status: 'active',
      })
      .onConflictDoUpdate({
        target: [integrations.userId, integrations.provider],
        set: {
          encryptedCredentials,
          scopes: input.scopes ?? [],
          status: 'active',
          disconnectedAt: null,
          updatedAt: new Date(),
        },
      })
      .returning()

    await writeAudit(db, {
      actorUserId: userId,
      action: AUDIT_ACTIONS.integrationConnected,
      entityType: 'integration',
      entityId: rows[0]!.id,
      data: { provider, scopes: input.scopes ?? [] }, // credentials deliberately excluded
    })
    return sanitize(rows[0]!)
  },

  /** Revoke — wipes stored credentials and records disconnectedAt. */
  async revoke(db: Database, userId: string, provider: string) {
    const rows = await db
      .update(integrations)
      .set({
        status: 'revoked',
        encryptedCredentials: null,
        disconnectedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(integrations.userId, userId), eq(integrations.provider, provider)))
      .returning()
    if (!rows[0]) throw notFound('integration not found')

    await writeAudit(db, {
      actorUserId: userId,
      action: AUDIT_ACTIONS.integrationRevoked,
      entityType: 'integration',
      entityId: rows[0].id,
      data: { provider },
    })
    return sanitize(rows[0])
  },
}

export { decryptSecret }
