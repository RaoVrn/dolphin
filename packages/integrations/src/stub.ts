import type {
  PeopleDataSource,
  PeopleSourceCapabilities,
  SearchPeopleInput,
  SearchPeopleResult,
} from './types.js'

/**
 * Placeholder source returning no results. Lets the campaign-processing
 * pipeline run end to end before a real compliant provider (official API /
 * user-authorized integration) is connected.
 */
export class StubPeopleDataSource implements PeopleDataSource {
  readonly name = 'stub'

  capabilities(): PeopleSourceCapabilities {
    return {
      supportedFilters: [
        'companies',
        'titles',
        'technologies',
        'locations',
        'seniorities',
        'industries',
        'keywords',
      ],
      requiresAuth: false,
    }
  }

  searchPeople(_input: SearchPeopleInput): Promise<SearchPeopleResult> {
    return Promise.resolve({ people: [] })
  }
}
