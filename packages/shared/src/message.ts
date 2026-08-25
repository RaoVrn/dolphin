import { z } from 'zod'

export const MESSAGE_CHANNELS = ['connection_note', 'email', 'inmail', 'other'] as const
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number]
export const messageChannelSchema = z.enum(MESSAGE_CHANNELS)

/**
 * Message lifecycle: a generated/written message starts as a draft; the
 * owner moves it to `ready` before any external action sends it (`sent` is
 * set only by a permitted external action, never by generation). `failed`
 * records generation errors; `discarded` is the soft-delete state.
 */
export const MESSAGE_STATUSES = ['draft', 'ready', 'sent', 'failed', 'discarded'] as const
export type MessageStatus = (typeof MESSAGE_STATUSES)[number]
export const messageStatusSchema = z.enum(MESSAGE_STATUSES)

export const generateMessageSchema = z.object({
  contactId: z.uuid(),
  channel: messageChannelSchema.default('connection_note'),
})

export type GenerateMessageInput = z.infer<typeof generateMessageSchema>

export const createMessageSchema = z.object({
  contactId: z.uuid(),
  channel: messageChannelSchema,
  subject: z.string().max(500).optional(),
  body: z.string().min(1).max(5000),
})

export type CreateMessageInput = z.infer<typeof createMessageSchema>

export const updateMessageSchema = z
  .object({
    status: z.enum(['ready', 'discarded']),
    body: z.string().min(1).max(5000),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'at least one field is required' })

export type UpdateMessageInput = z.infer<typeof updateMessageSchema>
