import { createLogger, type Logger } from '@dolphin/shared'

import { env } from '../env.js'

export const logger = createLogger({ service: 'api', level: env.LOG_LEVEL })

/** Module-level logger for services without a request context. */
export function getLogger(): Logger {
  return logger
}
