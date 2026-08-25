import {
  index,
  jsonb,
  pgEnum,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

import { campaigns } from './campaigns.js'
import { people } from './people.js'
import { users } from './users.js'

/** Enum values mirror packages/shared/src/workflow.ts — keep them in sync. */
export const workflowStatusEnum = pgEnum('workflow_status', [
  'discovered',
  'reviewed',
  'selected',
  'contacted',
  'connection_requested',
  'connected',
  'replied',
  'follow_up_required',
  'completed',
])

/**
 * A person within a campaign, carrying the networking workflow state for
 * that pairing. The same person can appear in multiple campaigns with
 * independent workflow states.
 */
export const campaignContacts = pgTable(
  'campaign_contacts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    personId: uuid('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    status: workflowStatusEnum('status').notNull().default('discovered'),
    notes: text('notes'),
    /** Source ranking (0–1) of how well this person matches the campaign criteria. */
    relevanceScore: real('relevance_score'),
    /** Why the person matched — recorded at discovery time. */
    matchExplanation: text('match_explanation'),
    /**
     * Milestone timestamps, set ONLY by the transition write path (in sync
     * with workflow_events). They are conveniences for filtering/sorting;
     * workflow_events remains the authoritative history.
     */
    selectedAt: timestamp('selected_at', { withTimezone: true }),
    contactedAt: timestamp('contacted_at', { withTimezone: true }),
    connectedAt: timestamp('connected_at', { withTimezone: true }),
    repliedAt: timestamp('replied_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('campaign_contacts_campaign_person_key').on(t.campaignId, t.personId),
    index('campaign_contacts_campaign_status_idx').on(t.campaignId, t.status),
    index('campaign_contacts_person_idx').on(t.personId),
  ],
)

/**
 * Immutable workflow transition log. Every status change on a
 * campaign_contact appends a row here — the workflow is fully auditable.
 */
export const workflowEvents = pgTable(
  'workflow_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => campaignContacts.id, { onDelete: 'cascade' }),
    /** Null only for the initial 'discovered' event. */
    fromStatus: workflowStatusEnum('from_status'),
    toStatus: workflowStatusEnum('to_status').notNull(),
    /** Null actor = system (background job). */
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('workflow_events_contact_idx').on(t.contactId)],
)
