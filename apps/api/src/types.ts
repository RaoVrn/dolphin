import type { Logger } from '@dolphin/shared'

/** Hono context variables shared across middleware and routes. */
export type AppVariables = {
  requestId: string
  logger: Logger
  user: AuthUser
}

export interface AuthUser {
  id: string
  email: string
  name: string | null
}
