import { createJobQueue, type JobQueue } from '@dolphin/jobs'

import { getDb } from './db.js'

let queue: JobQueue | undefined

export function getQueue(): JobQueue {
  queue ??= createJobQueue(getDb())
  return queue
}
