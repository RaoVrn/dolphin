import { AiRegistry, StubAiProvider } from '@dolphin/ai'
import type { AiProvider } from '@dolphin/ai'

import { env } from '../env.js'

/**
 * AI provider abstraction for the API. The active provider is selected by
 * AI_PROVIDER env (default `stub` — deterministic template, no external
 * calls). Real providers register in @dolphin/ai and are selected here
 * without touching route or service code.
 */
const registry = new AiRegistry().register(new StubAiProvider())

let cached: AiProvider | undefined

export function getAiProvider(): AiProvider {
  cached ??= registry.get(env.AI_PROVIDER)
  return cached
}

export function aiProvidersAvailable(): string[] {
  return registry.list()
}
