import { Hono } from 'hono'
import { z } from 'zod'

import { requireAuth } from '../../middleware/auth.js'
import { requireAuthenticatedUser } from '../../services/auth.js'
import { integrationService } from '../../services/integrations.js'
import { getDb } from '../../lib/db.js'
import { validate } from '../../lib/validate.js'
import type { AppVariables } from '../../types.js'

const connectSchema = z.object({
  /** Opaque provider credentials (tokens, API keys). Encrypted at rest; never logged or returned. */
  credentials: z.record(z.string(), z.string().min(1)),
  scopes: z.array(z.string().min(1).max(200)).max(50).optional(),
})

export const integrationsRoutes = new Hono<{ Variables: AppVariables }>()
  .use(requireAuth)

  /** Registered data sources and their capabilities. */
  .get('/integrations/providers', (c) => {
    requireAuthenticatedUser(c)
    return c.json({ providers: integrationService.availableProviders() })
  })

  .get('/integrations', async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    return c.json({ integrations: await integrationService.list(db, user.id) })
  })

  /** Connection state for one provider: available | connected | disconnected | error. */
  .get('/integrations/:provider', async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const state = await integrationService.getState(db, user.id, c.req.param('provider'))
    return c.json(state)
  })

  /** Connect (or reconnect) a provider. Credentials encrypted at rest. */
  .post('/integrations/:provider/connect', validate('json', connectSchema), async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    const integration = await integrationService.connect(
      db,
      user.id,
      c.req.param('provider'),
      c.req.valid('json'),
    )
    return c.json({ integration }, 201)
  })

  /** Revoke — wipes stored credentials (204). */
  .delete('/integrations/:provider', async (c) => {
    const db = getDb()
    const user = requireAuthenticatedUser(c)
    await integrationService.revoke(db, user.id, c.req.param('provider'))
    return c.body(null, 204)
  })
