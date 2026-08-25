import { z } from 'zod'

/**
 * Compliant integration sources only: official APIs, user-authorized
 * (OAuth) connections, and other permitted data providers.
 *
 * Scraping, stealth automation, CAPTCHA/anti-bot bypassing, and any
 * technique designed to evade platform restrictions are explicitly out of
 * scope for this layer.
 */
export const INTEGRATION_PROVIDERS = ['linkedin_oauth', 'apollo', 'hunter', 'stub'] as const
export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number]

export const createIntegrationSchema = z.object({
  provider: z.string().min(1).max(100),
  /** Opaque provider credentials (tokens, API keys). Encrypted at rest; never logged or returned by the API. */
  credentials: z.record(z.string(), z.string().min(1)),
  scopes: z.array(z.string().min(1).max(200)).max(50).optional(),
})

export type CreateIntegrationInput = z.infer<typeof createIntegrationSchema>
