import { index, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

import { campaigns } from './campaigns.js'
import { people } from './people.js'
import { users } from './users.js'

export const auditResultEnum = pgEnum('audit_result', ['success', 'failure'])

/**
 * Append-only audit trail for every important networking action: who
 * initiated it, which campaign caused it, what data was used, what
 * happened, and the result (with error if applicable).
 *
 * Never write secrets here — `data` must be pre-sanitized by the caller.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** Null = system action (background job). Preserved on user deletion. */
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id'),
    campaignId: uuid('campaign_id').references(() => campaigns.id, { onDelete: 'set null' }),
    /** Direct person filter for activity-history queries; null when not person-scoped. */
    personId: uuid('person_id').references(() => people.id, { onDelete: 'set null' }),
    result: auditResultEnum('result').notNull().default('success'),
    data: jsonb('data').$type<Record<string, unknown>>(),
    error: text('error'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('audit_actor_idx').on(t.actorUserId),
    index('audit_entity_idx').on(t.entityType, t.entityId),
    index('audit_campaign_idx').on(t.campaignId),
    index('audit_person_idx').on(t.personId),
  ],
)
