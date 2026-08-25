import { auditLog, type Database } from '@dolphin/db'
import type { AuditAction, AuditResult, Logger } from '@dolphin/shared'

import { getLogger } from './logger.js'

export interface AuditEntry {
  actorUserId?: string | null
  action: AuditAction
  entityType: string
  entityId?: string
  campaignId?: string
  personId?: string
  result?: AuditResult
  /** Must be pre-sanitized — never include credentials or tokens. */
  data?: Record<string, unknown>
  error?: string
  ip?: string | null
  userAgent?: string | null
}

/**
 * Append one audit_log row. Audit failures are logged but never break the
 * business operation that produced them. `logger` is optional — services
 * use the module logger when no request logger is available.
 */
export async function writeAudit(db: Database, entry: AuditEntry, logger?: Logger): Promise<void> {
  const log = logger ?? getLogger()
  try {
    await db.insert(auditLog).values({
      actorUserId: entry.actorUserId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      campaignId: entry.campaignId,
      personId: entry.personId,
      result: entry.result ?? 'success',
      data: entry.data,
      error: entry.error,
      ip: entry.ip,
      userAgent: entry.userAgent,
    })
  } catch (error) {
    log.error('audit write failed', {
      action: entry.action,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
