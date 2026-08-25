import { createLogger } from '@dolphin/shared'

import { env } from '../env.js'

export const logger = createLogger({ service: 'api', level: env.LOG_LEVEL })
