import { z } from 'zod'

export const SENIORITIES = [
  'intern',
  'junior',
  'mid',
  'senior',
  'staff',
  'lead',
  'manager',
  'director',
  'vp',
  'c_level',
  'founder',
] as const

export type Seniority = (typeof SENIORITIES)[number]

export const senioritySchema = z.enum(SENIORITIES)

export const CAMPAIGN_STATUSES = ['draft', 'active', 'paused', 'completed', 'archived'] as const
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number]
export const campaignStatusSchema = z.enum(CAMPAIGN_STATUSES)

/**
 * Allowed campaign lifecycle transitions (enforced by the API; 409 on
 * invalid moves). `archived` is terminal.
 */
export const CAMPAIGN_TRANSITIONS: Record<CampaignStatus, readonly CampaignStatus[]> = {
  draft: ['active', 'archived'],
  active: ['paused', 'completed', 'archived'],
  paused: ['active', 'completed', 'archived'],
  completed: ['archived'],
  archived: [],
}

export function canTransitionCampaign(from: CampaignStatus, to: CampaignStatus): boolean {
  return CAMPAIGN_TRANSITIONS[from].includes(to)
}

const filterList = (max: number) => z.array(z.string().min(1).max(200)).max(max).optional()

/**
 * Campaign search filters. Stored as JSONB on `campaigns.filters` so new
 * filter dimensions can be added without schema migrations — extend this
 * schema (and bump `filtersVersion` if the shape breaks compatibility).
 *
 * All fields are optional; an empty object matches "no constraints".
 * Unknown keys are rejected to catch client bugs early.
 */
export const campaignFiltersSchema = z
  .strictObject({
    companies: filterList(100),
    titles: filterList(100),
    technologies: filterList(100),
    locations: filterList(100),
    seniorities: z.array(senioritySchema).max(SENIORITIES.length).optional(),
    industries: filterList(100),
    keywords: filterList(50),
  })
  .default({})

export type CampaignFilters = z.infer<typeof campaignFiltersSchema>

export const createCampaignSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  filters: campaignFiltersSchema,
})

export type CreateCampaignInput = z.infer<typeof createCampaignSchema>

export const updateCampaignSchema = z
  .object({
    name: z.string().min(1).max(200),
    description: z.string().max(2000).nullable(),
    filters: campaignFiltersSchema,
    status: campaignStatusSchema,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'at least one field is required' })

export type UpdateCampaignInput = z.infer<typeof updateCampaignSchema>
