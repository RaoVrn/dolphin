import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

/**
 * Foundation table for future authentication.
 * Product-domain tables belong in their own schema files under src/schema/.
 */
export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})
