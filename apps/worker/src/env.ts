import { z } from 'zod'

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Required — the worker is a database consumer. */
  DATABASE_URL: z.url(),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  /** Registered AI provider name (see @dolphin/ai). */
  AI_PROVIDER: z.string().default('stub'),
  /** Registered people data source name (see @dolphin/integrations). */
  PEOPLE_SOURCE: z.string().default('stub'),
  POLL_INTERVAL_MS: z.coerce.number().int().positive().default(2000),
})

export type Env = z.infer<typeof envSchema>

/**
 * Strict validation — the worker refuses to start without required
 * variables. Failures print exactly which variable is missing and how to
 * set it up (the raw ZodError stack is deliberately not shown).
 */
function loadEnv(): Env {
  const result = envSchema.safeParse(process.env)
  if (!result.success) {
    for (const issue of result.error.issues) {
      const path = issue.path.join('.') || '(root)'
      console.error(`dolphin/worker: invalid environment — ${path}: ${issue.message}`)
    }
    console.error(
      'dolphin/worker: copy .env.example to .env at the repo root and set the required ' +
        'variables (see README → Local setup), then run npm run dev again.',
    )
    process.exit(1)
  }
  return result.data
}

export const env = loadEnv()
