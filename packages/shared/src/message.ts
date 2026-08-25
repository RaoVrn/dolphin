import { z } from 'zod'

export const MESSAGE_CHANNELS = ['connection_note', 'email', 'inmail', 'other'] as const
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number]
export const messageChannelSchema = z.enum(MESSAGE_CHANNELS)

export const MESSAGE_STATUSES = ['draft', 'approved', 'rejected', 'sent', 'failed'] as const
export type MessageStatus = (typeof MESSAGE_STATUSES)[number]
export const messageStatusSchema = z.enum(MESSAGE_STATUSES)

export const generateMessageSchema = z.object({
  channel: messageChannelSchema.default('connection_note'),
  /** Force a new message even if one was already generated for this contact+channel. */
  regenerate: z.boolean().default(false),
})

export type GenerateMessageInput = z.infer<typeof generateMessageSchema>

export const updateMessageSchema = z
  .object({
    status: z.enum(['approved', 'rejected']),
    body: z.string().min(1).max(5000),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'at least one field is required' })

export type UpdateMessageInput = z.infer<typeof updateMessageSchema>
