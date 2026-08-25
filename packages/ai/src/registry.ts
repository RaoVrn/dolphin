import type { AiProvider } from './types.js'

/**
 * Registry of AI providers. Select the active provider via config
 * (AI_PROVIDER env); additional providers register here without touching
 * call sites.
 */
export class AiRegistry {
  private readonly providers = new Map<string, AiProvider>()

  register(provider: AiProvider): this {
    this.providers.set(provider.name, provider)
    return this
  }

  get(name: string): AiProvider {
    const provider = this.providers.get(name)
    if (!provider) {
      throw new Error(
        `AI provider "${name}" is not registered. Available: ${[...this.providers.keys()].join(', ') || '(none)'}`,
      )
    }
    return provider
  }

  list(): string[] {
    return [...this.providers.keys()]
  }
}
