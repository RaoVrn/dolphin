import { sql } from 'drizzle-orm'
import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

/**
 * Normalized professional profile discovered via a compliant data source.
 *
 * Only `fullName`/`source` are guaranteed — every other field is nullable
 * because sources provide different subsets. Source-specific extras live in
 * `metadata`. Dedupe keys: (source, externalId) and profileUrl (when known).
 */
export const people = pgTable(
  'people',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    fullName: text('full_name').notNull(),
    headline: text('headline'),
    company: text('company'),
    title: text('title'),
    location: text('location'),
    profileUrl: text('profile_url'),
    profileImageUrl: text('profile_image_url'),
    bio: text('bio'),
    technologies: jsonb('technologies').$type<string[]>().notNull().default([]),
    source: text('source').notNull(),
    externalId: text('external_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    discoveredAt: timestamp('discovered_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    // Postgres allows multiple NULLs in unique columns, so rows without
    // externalId/profileUrl never collide.
    uniqueIndex('people_source_external_id_key').on(t.source, t.externalId),
    uniqueIndex('people_profile_url_key')
      .on(t.profileUrl)
      .where(sql`${t.profileUrl} is not null`),
    index('people_company_idx').on(t.company),
  ],
)
