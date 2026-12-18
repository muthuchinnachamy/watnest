import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { checkCronSecret } from '@/lib/cron-auth'
import { runReportsCron } from '@/lib/reports/send-summary'

/**
 * POST /api/cron/reports — canonical cron namespace (audit item:
 * every scheduled job gets one consistent URL shape so
 * supabase/migrations/045's pg_cron schedule has a single pattern,
 * https://<host>/api/cron/<job>, to point net.http_post at). The
 * legacy GET /api/reports/cron stays as a thin alias calling the
 * same runReportsCron — see that route's comment.
 *
 * Idempotent: runReportsCron's per-business, per-period claim
 * (report_runs' UNIQUE constraint) makes a retried/duplicate run a
 * safe no-op rather than a duplicate send.
 */
export async function POST(request: Request) {
  if (!process.env.CRON_SECRET && !process.env.AUTOMATION_CRON_SECRET) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (!checkCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const startedAt = new Date().toISOString()
  console.log(`[cron:reports] start ${startedAt}`)
  try {
    const result = await runReportsCron(supabaseAdmin())
    console.log(`[cron:reports] done ${new Date().toISOString()}`, result)
    return NextResponse.json(result)
  } catch (error) {
    console.error(`[cron:reports] failed ${new Date().toISOString()}`, error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Cron run failed' }, { status: 500 })
  }
}
