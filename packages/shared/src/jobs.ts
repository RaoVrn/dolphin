import { z } from 'zod'

import { messageChannelSchema } from './message.js'

/**
 * Background job types and their payload schemas.
 *
 * Payloads are validated with these schemas on enqueue AND on dequeue, so a
 * bad payload can never reach a handler. Every job carries an idempotency
 * key (unique in the `jobs` table); handlers must be safe to retry.
 */
export const JOB_TYPES = [
  'campaign.process',
  'profile.enrich',
  'message.generate',
  'integration.event',
  'followup.check',
] as const

export type JobType = (typeof JOB_TYPES)[number]

export const jobPayloadSchemas = {
  'campaign.process': z.object({ campaignId: z.uuid() }),
  'profile.enrich': z.object({ personId: z.uuid() }),
  'message.generate': z.object({
    contactId: z.uuid(),
    channel: messageChannelSchema.default('connection_note'),
  }),
  'integration.event': z.object({
    integrationId: z.uuid(),
    eventType: z.string().min(1).max(200),
    data: z.record(z.string(), z.unknown()).optional(),
  }),
  'followup.check': z.object({}),
} satisfies Record<JobType, z.ZodType>

export type JobPayload<T extends JobType> = z.infer<(typeof jobPayloadSchemas)[T]>

export const JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'cancelled'] as const
export type JobStatus = (typeof JOB_STATUSES)[number]
