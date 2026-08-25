import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'

import { env } from './env.js'

const app = new Hono()

app.use('*', logger())
app.use('*', cors())

app.get('/health', (c) =>
  c.json({
    status: 'ok',
    service: 'dolphin-api',
    timestamp: new Date().toISOString(),
  }),
)

serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`🐬 Dolphin API listening on http://localhost:${info.port}`)
})
