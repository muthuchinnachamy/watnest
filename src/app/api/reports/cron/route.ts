import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { checkCronSecret } from '@/lib/cron-auth'
import { runReportsCron } from '@/lib/reports/send-summary'

/**
 * T9 item 3. Hit on a schedule (same x-cron-secret convention as
 * automations/cron and flows/cron).
 *
 * Kept as a GET alias of POST /api/cron/reports (the newer, canonical
 * path pg_cron schedules — see supabase/migrations/045) for any
 * already-configured external pinger that still points here. Both
 * call the exact same runReportsCron gating + fan-out.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET && !process.env.AUTOMATION_CRON_SECRET) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (!checkCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    return NextResponse.json(await runReportsCron(supabaseAdmin()))
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Cron run failed' }, { status: 500 })
  }
}
