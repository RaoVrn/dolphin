import type { PeopleDataSource } from './types.js'

/**
 * Registry of people data sources. The worker picks a source by name
 * (PEOPLE_SOURCE env); real providers register here next to the stub
 * without changing the campaign-processing handler.
 */
export class IntegrationRegistry {
  private readonly sources = new Map<string, PeopleDataSource>()

  register(source: PeopleDataSource): this {
    this.sources.set(source.name, source)
    return this
  }

  get(name: string): PeopleDataSource {
    const source = this.sources.get(name)
    if (!source) {
      throw new Error(
        `People data source "${name}" is not registered. Available: ${[...this.sources.keys()].join(', ') || '(none)'}`,
      )
    }
    return source
  }

  list(): PeopleDataSource[] {
    return [...this.sources.values()]
  }
}
