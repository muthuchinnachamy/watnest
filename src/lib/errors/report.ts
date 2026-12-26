import * as Sentry from '@sentry/nextjs'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { logger } from '@/lib/logger'

/** Matches app_errors.source's CHECK constraint (migration 053). */
export type ErrorSource = 'api' | 'worker' | 'webhook' | 'cron'

export interface ReportErrorInput {
  source: ErrorSource
  /** A short, stable machine code — e.g. 'template_rejected',
   *  'invalid_signature', 'broadcast_failed' — not the raw exception
   *  message, so the Admin → Errors page can filter/group by it. */
  code: string
  message: string
  businessId?: string | null
  /** Structured context for debugging — never a message body, phone
   *  number or email; those are the PII this table exists to avoid. */
  context?: Record<string, unknown>
}

/**
 * P0 admin/client management Part E: the one place application code
 * reports an actionable error for admins (and, for the right codes,
 * the owner-facing banner) to see. Writes app_errors (migration 053)
 * and forwards to Sentry (tagged with business_id/source/code so it's
 * filterable there too — a no-op when SENTRY_DSN isn't set, since
 * Sentry.init ran with `enabled: false`).
 *
 * Never throws — a failure to report an error must never mask or
 * compound the error it's trying to report.
 */
export async function reportError(input: ReportErrorInput): Promise<void> {
  const { source, code, message, businessId = null, context } = input

  logger.error(message, { business_id: businessId, source, code })

  try {
    const db = supabaseAdmin()
    const { error } = await db.from('app_errors').insert({
      business_id: businessId,
      source,
      code,
      message,
      context: context ?? null,
    })
    if (error) {
      logger.error('failed to write app_errors row', { source, code, db_error: error.message })
    }
  } catch (err) {
    logger.error('failed to write app_errors row', {
      source,
      code,
      db_error: err instanceof Error ? err.message : String(err),
    })
  }

  Sentry.captureMessage(message, {
    level: 'error',
    tags: { business_id: businessId ?? 'none', source, code },
  })
}
