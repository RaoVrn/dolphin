/**
 * Minimal structured JSON logger with secret redaction.
 * No dependencies; swappable for pino/otel later without changing call sites.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }

/** Keys whose values are redacted from logs (matched case-insensitively, substring). */
const SENSITIVE_KEYS = [
  'password',
  'passwd',
  'secret',
  'token',
  'authorization',
  'cookie',
  'credential',
  'apikey',
  'api_key',
  'encryption',
  'private',
]

function isSensitiveKey(key: string): boolean {
  const k = key.toLowerCase()
  return SENSITIVE_KEYS.some((s) => k.includes(s))
}

function redact(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value
  if (typeof value !== 'object') return value
  if (seen.has(value)) return '[circular]'
  seen.add(value)
  if (Array.isArray(value)) return value.map((v) => redact(v, seen))
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) {
    out[k] = isSensitiveKey(k) ? '[redacted]' : redact(v, seen)
  }
  return out
}

export interface Logger {
  debug: (msg: string, fields?: Record<string, unknown>) => void
  info: (msg: string, fields?: Record<string, unknown>) => void
  warn: (msg: string, fields?: Record<string, unknown>) => void
  error: (msg: string, fields?: Record<string, unknown>) => void
  child: (bindings: Record<string, unknown>) => Logger
}

export function createLogger(options: {
  service: string
  level?: LogLevel
  bindings?: Record<string, unknown>
}): Logger {
  const minLevel = LEVEL_ORDER[options.level ?? 'info']
  const base = { service: options.service, ...options.bindings }

  const write = (level: LogLevel, msg: string, fields?: Record<string, unknown>) => {
    if (LEVEL_ORDER[level] < minLevel) return
    const line = {
      ts: new Date().toISOString(),
      level,
      ...base,
      msg,
      ...(fields ? (redact(fields, new WeakSet()) as Record<string, unknown>) : {}),
    }
    const sink = level === 'error' || level === 'warn' ? process.stderr : process.stdout
    sink.write(JSON.stringify(line) + '\n')
  }

  return {
    debug: (msg, fields) => write('debug', msg, fields),
    info: (msg, fields) => write('info', msg, fields),
    warn: (msg, fields) => write('warn', msg, fields),
    error: (msg, fields) => write('error', msg, fields),
    child: (bindings) =>
      createLogger({
        service: options.service,
        level: options.level,
        bindings: { ...base, ...bindings },
      }),
  }
}
