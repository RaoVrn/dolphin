import { z } from 'zod'

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  /** Optional at boot so /health works without a database; DB routes fail closed with a clear error. */
  DATABASE_URL: z.url().optional(),
  /** base64-encoded 32 bytes — generate with `openssl rand -base64 32`. Required for integrations. */
  ENCRYPTION_KEY: z.string().min(1).optional(),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  /** Registered AI provider name (see @dolphin/ai). */
  AI_PROVIDER: z.string().default('stub'),
  /** Comma-separated allowed CORS origins. */
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  /** Global rate limit, requests per minute per principal (user or IP). */
  RATE_LIMIT_RPM: z.coerce.number().int().positive().default(100),
})

export const env = envSchema.parse(process.env)
export type Env = z.infer<typeof envSchema>
