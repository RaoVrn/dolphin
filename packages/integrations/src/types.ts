import type { CampaignFilters, DiscoveredPerson } from '@dolphin/shared'

export interface SearchPeopleInput {
  filters: CampaignFilters
  limit?: number
  cursor?: string
}

export interface SearchPeopleResult {
  people: DiscoveredPerson[]
  cursor?: string
}

export interface PeopleSourceCapabilities {
  /** Filter dimensions this source can apply server-side. */
  supportedFilters: (keyof CampaignFilters)[]
  /** True when the source needs stored user credentials (OAuth/API key). */
  requiresAuth: boolean
}

/**
 * People data source abstraction.
 *
 * COMPLIANCE: implementations must only use permitted data access —
 * official APIs, user-authorized OAuth integrations, or licensed data
 * providers. No scraping, stealth automation, CAPTCHA/anti-bot bypassing,
 * or any technique intended to evade platform restrictions.
 */
export interface PeopleDataSource {
  readonly name: string
  capabilities(): PeopleSourceCapabilities
  searchPeople(input: SearchPeopleInput): Promise<SearchPeopleResult>
}
