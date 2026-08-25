import { jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

import { users } from './users.js'

export const integrationStatusEnum = pgEnum('integration_status', ['active', 'revoked', 'error'])

/**
 * A user's connection to a compliant external data source (official API or
 * user-authorized OAuth). Credentials are AES-256-GCM encrypted before
 * storage (`encryptedCredentials`) and are never returned by the API.
 */
export const integrations = pgTable(
  'integrations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    status: integrationStatusEnum('status').notNull().default('active'),
    /** base64(iv | authTag | ciphertext), produced by apps/api/src/lib/crypto.ts */
    encryptedCredentials: text('encrypted_credentials'),
    scopes: jsonb('scopes').$type<string[]>().notNull().default([]),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    /** Set when the integration is revoked/disconnected. */
    disconnectedAt: timestamp('disconnected_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('integrations_user_provider_key').on(t.userId, t.provider)],
)
