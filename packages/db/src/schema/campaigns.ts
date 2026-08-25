import { index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

import type { CampaignFilters } from '@dolphin/shared'

import { users } from './users.js'

export const campaignStatusEnum = pgEnum('campaign_status', [
  'draft',
  'active',
  'paused',
  'completed',
  'archived',
])

/**
 * A search campaign, e.g. "software engineers at Samsung working with Python".
 *
 * `filters` is JSONB validated by `campaignFiltersSchema` (@dolphin/shared) at
 * the API boundary, so new filter dimensions ship without a migration.
 * Bump `filtersVersion` when the filter shape changes incompatibly.
 */
export const campaigns = pgTable(
  'campaigns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    status: campaignStatusEnum('status').notNull().default('draft'),
    filters: jsonb('filters').$type<CampaignFilters>().notNull().default({}),
    filtersVersion: integer('filters_version').notNull().default(1),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('campaigns_user_idx').on(t.userId), index('campaigns_status_idx').on(t.status)],
)
