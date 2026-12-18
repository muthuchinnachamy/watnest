import { NextResponse } from 'next/server'
import { runFlowsCron } from '@/lib/flows/cron'
import { checkCronSecret } from '@/lib/cron-auth'

/**
 * POST /api/cron/flows — canonical cron namespace (see
 * /api/cron/reports's comment). The legacy GET /api/flows/cron stays
 * as a thin alias calling the same runFlowsCron sweep.
 *
 * Idempotent: a run is only marked `timed_out` while its guard
 * `.eq('status', 'active')` still matches, so a retried/overlapping
 * sweep never re-marks (or double-logs an event for) the same run.
 */
export async function POST(request: Request) {
  if (!process.env.CRON_SECRET && !process.env.AUTOMATION_CRON_SECRET) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (!checkCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const startedAt = new Date().toISOString()
  console.log(`[cron:flows] start ${startedAt}`)
  try {
    const result = await runFlowsCron()
    console.log(`[cron:flows] done ${new Date().toISOString()}`, result)
    return NextResponse.json(result)
  } catch (error) {
    console.error(`[cron:flows] failed ${new Date().toISOString()}`, error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Cron run failed' }, { status: 500 })
  }
}
