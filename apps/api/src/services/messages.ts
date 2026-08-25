import { and, count, desc, eq, inArray, type SQL } from 'drizzle-orm'

import { messages, userProfiles, users, type Database } from '@dolphin/db'
import {
  AUDIT_ACTIONS,
  conflict,
  notFound,
  type MessageChannel,
  type MessageStatus,
} from '@dolphin/shared'

import { writeAudit } from '../lib/audit.js'
import { ProviderError } from '../lib/errors.js'
import { getAiProvider } from './ai.js'
import { contactService } from './contacts.js'

export interface MessageListFilters {
  contactId?: string
  status?: MessageStatus
  limit: number
  offset: number
}

export const messageService = {
  /**
   * Messages belonging to the user: scoped via their campaigns' contacts.
   */
  async list(db: Database, userId: string, filters: MessageListFilters) {
    const contactIds = await contactService.idsOfUserCampaigns(db, userId)
    const conditions: SQL[] = [
      inArray(
        messages.contactId,
        contactIds.length > 0 ? contactIds : ['00000000-0000-0000-0000-000000000000'],
      ),
    ]
    if (filters.contactId) conditions.push(eq(messages.contactId, filters.contactId))
    if (filters.status) conditions.push(eq(messages.status, filters.status))
    const where = and(...conditions)

    const rows = await db
      .select()
      .from(messages)
      .where(where)
      .orderBy(desc(messages.createdAt))
      .limit(filters.limit)
      .offset(filters.offset)
    const totalRow = await db
      .select({ total: count(messages.id) })
      .from(messages)
      .where(where)

    return {
      messages: rows,
      total: totalRow[0]?.total ?? 0,
      limit: filters.limit,
      offset: filters.offset,
    }
  },

  /** Fetch one of the user's messages via contact→campaign ownership. */
  async get(db: Database, messageId: string, userId: string) {
    const contactIds = await contactService.idsOfUserCampaigns(db, userId)
    const rows = await db
      .select()
      .from(messages)
      .where(and(eq(messages.id, messageId), inArray(messages.contactId, contactIds)))
      .limit(1)
    if (!rows[0]) throw notFound('message not found')
    return rows[0]
  },

  /** Manually written message — always starts as a draft. */
  async create(
    db: Database,
    userId: string,
    input: { contactId: string; channel: MessageChannel; subject?: string; body: string },
  ) {
    const { contact, campaign } = await contactService.get(db, input.contactId, userId)

    const rows = await db
      .insert(messages)
      .values({
        contactId: contact.id,
        channel: input.channel,
        subject: input.subject,
        body: input.body,
        status: 'draft',
        generatedBy: 'user',
      })
      .returning()

    await writeAudit(db, {
      actorUserId: userId,
      action: AUDIT_ACTIONS.messageCreated,
      entityType: 'message',
      entityId: rows[0]!.id,
      campaignId: campaign.id,
      personId: contact.personId,
      data: { channel: input.channel },
    })
    return rows[0]!
  },

  /** Update body (while not sent) and/or move draft → ready | discarded. */
  async update(
    db: Database,
    messageId: string,
    userId: string,
    input: { status?: 'ready' | 'discarded'; body?: string },
  ) {
    const existing = await messageService.get(db, messageId, userId)
    if (existing.status === 'sent') throw conflict('cannot modify a sent message')
    if (existing.status === 'failed' && input.body === undefined && input.status !== 'discarded') {
      throw conflict('failed messages must be edited or discarded')
    }
    if (input.body !== undefined && input.body !== existing.body) {
      // Edited by a human — record the edit in the audit trail (provenance stays on messages).
      await writeAudit(db, {
        actorUserId: userId,
        action: AUDIT_ACTIONS.messageUpdated,
        entityType: 'message',
        entityId: messageId,
        data: { field: 'body' },
      })
    }

    const rows = await db
      .update(messages)
      .set({
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.body !== undefined ? { body: input.body } : {}),
        updatedAt: new Date(),
      })
      .where(eq(messages.id, messageId))
      .returning()
    return rows[0]!
  },

  /** Hard delete (audited). Soft discard is PATCH {status: 'discarded'}. */
  async remove(db: Database, messageId: string, userId: string) {
    const existing = await messageService.get(db, messageId, userId)
    await db.delete(messages).where(eq(messages.id, messageId))
    await writeAudit(db, {
      actorUserId: userId,
      action: AUDIT_ACTIONS.messageDeleted,
      entityType: 'message',
      entityId: messageId,
      data: { status: existing.status },
    })
  },

  /**
   * Generate an AI-drafted message for a contact through the AI provider
   * abstraction (stub by default). Persisted as a DRAFT — generation never
   * marks a message sent. Synchronous so the frontend receives the draft
   * directly; the background `message.generate` job remains for batch use.
   */
  async generate(
    db: Database,
    userId: string,
    input: { contactId: string; channel: MessageChannel },
  ) {
    const { contact, campaign, person } = await contactService.get(db, input.contactId, userId)

    const [sender] = await db
      .select({ user: users, profile: userProfiles })
      .from(users)
      .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
      .where(eq(users.id, userId))
      .limit(1)

    const provider = getAiProvider()
    let generated
    try {
      generated = await provider.generateMessage({
        person: {
          fullName: person.fullName,
          headline: person.headline,
          company: person.company,
          title: person.title,
          location: person.location,
          technologies: person.technologies,
        },
        channel: input.channel,
        sender: sender
          ? {
              name: sender.user.name,
              headline: sender.profile?.headline,
              currentCompany: sender.profile?.currentCompany,
            }
          : undefined,
        campaignName: campaign.name,
      })
    } catch (error) {
      throw new ProviderError(
        `message generation failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    }

    const rows = await db
      .insert(messages)
      .values({
        contactId: contact.id,
        channel: input.channel,
        subject: generated.subject,
        body: generated.body,
        status: 'draft',
        generatedBy: 'ai',
        provider: generated.provider,
        model: generated.model,
        promptVersion: generated.promptVersion,
      })
      .returning()

    await writeAudit(db, {
      actorUserId: userId,
      action: AUDIT_ACTIONS.messageGenerated,
      entityType: 'message',
      entityId: rows[0]!.id,
      campaignId: campaign.id,
      personId: contact.personId,
      data: { provider: generated.provider, model: generated.model, channel: input.channel },
    })
    return rows[0]!
  },
}
