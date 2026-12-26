/**
 * P0 admin/client management Part E item 2: a structured logger — one
 * JSON object per line to stdout/stderr, which is exactly what PM2
 * already captures line-by-line, so its logs stay readable (each line
 * is still one grep-able/jq-able unit, just structured instead of a
 * free-text string). Deliberately minimal — no new dependency — since
 * the full feature set the spec asks for (level, msg, business_id,
 * route, request_id) is a JSON.stringify call, not a library.
 *
 * Callers choose every field explicitly, so PII never ends up here by
 * accident the way it could with a logger that auto-captures request
 * bodies: never pass a message body, phone number or email as a field.
 */

type Level = 'info' | 'warn' | 'error'

export interface LogFields {
  business_id?: string | null
  route?: string
  request_id?: string
  [key: string]: unknown
}

function write(level: Level, msg: string, fields: LogFields) {
  const line = JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields })
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}

export const logger = {
  info: (msg: string, fields: LogFields = {}) => write('info', msg, fields),
  warn: (msg: string, fields: LogFields = {}) => write('warn', msg, fields),
  error: (msg: string, fields: LogFields = {}) => write('error', msg, fields),
}
