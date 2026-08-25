import { zValidator } from '@hono/zod-validator'
import type { z } from 'zod'

import { badRequest } from '@dolphin/shared'

/**
 * zValidator wrapper producing the standard error shape on failure.
 * Throws AppError(400) which the global error handler formats.
 */
export const validate = <S extends z.ZodType>(target: 'json' | 'query' | 'param', schema: S) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  zValidator(target, schema as any, (result) => {
    if (!result.success) {
      throw badRequest('request validation failed', { issues: result.error.issues })
    }
  })
