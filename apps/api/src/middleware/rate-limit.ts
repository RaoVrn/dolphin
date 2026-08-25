import type { Context } from 'hono'
import { createMiddleware } from 'hono/factory'

import { tooManyRequests } from '@dolphin/shared'

interface Window {
  count: number
  resetAt: number
}

interface RateLimitOptions {
  limit: number
  windowMs: number
  keyFn?: (c: Context) => string
}

const MAX_KEYS = 10_000

/**
 * Fixed-window in-memory rate limiter. Per-process and best-effort —
 * swap for Redis (same middleware contract) before multi-instance deploys.
 */
export function rateLimit({ limit, windowMs, keyFn }: RateLimitOptions) {
  const hits = new Map<string, Window>()

  return createMiddleware(async (c, next) => {
    const key = keyFn?.(c) ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'anonymous'
    const now = Date.now()

    let window = hits.get(key)
    if (!window || window.resetAt <= now) {
      window = { count: 0, resetAt: now + windowMs }
      hits.set(key, window)
    }
    window.count += 1

    // Bound memory: drop expired windows when the map grows large.
    if (hits.size > MAX_KEYS) {
      for (const [k, w] of hits) if (w.resetAt <= now) hits.delete(k)
    }

    const remaining = Math.max(0, limit - window.count)
    c.header('x-ratelimit-limit', String(limit))
    c.header('x-ratelimit-remaining', String(remaining))

    if (window.count > limit) {
      const retryAfter = Math.ceil((window.resetAt - now) / 1000)
      c.header('retry-after', String(retryAfter))
      throw tooManyRequests(retryAfter)
    }

    await next()
  })
}
