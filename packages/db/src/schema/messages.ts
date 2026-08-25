import { index, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

import { campaignContacts } from './contacts.js'

/** Enum values mirror packages/shared/src/message.ts — keep them in sync. */
export const messageChannelEnum = pgEnum('message_channel', [
  'connection_note',
  'email',
  'inmail',
  'other',
])

export const messageStatusEnum = pgEnum('message_status', [
  'draft',
  'approved',
  'rejected',
  'sent',
  'failed',
])

/**
 * AI-generated (or user-written) outreach message for a contact.
 * Provider/model/promptVersion are recorded for traceability and quality
 * analysis; generation runs through the AI provider abstraction so models
 * can be swapped without schema changes.
 */
export const messages = pgTable(
  'messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => campaignContacts.id, { onDelete: 'cascade' }),
    channel: messageChannelEnum('channel').notNull(),
    subject: text('subject'),
    body: text('body').notNull(),
    status: messageStatusEnum('status').notNull().default('draft'),
    generatedBy: text('generated_by', { enum: ['ai', 'user'] })
      .notNull()
      .default('ai'),
    provider: text('provider'),
    model: text('model'),
    promptVersion: text('prompt_version'),
    /** Token usage / cost when the provider reports it (stub providers omit it). */
    usage: jsonb('usage').$type<Record<string, unknown>>(),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('messages_contact_idx').on(t.contactId)],
)
