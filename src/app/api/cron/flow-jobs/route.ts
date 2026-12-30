import { NextResponse } from 'next/server'
import { runFlowScheduledJobsCron } from '@/lib/flows/scheduled-jobs'
import { checkCronSecret } from '@/lib/cron-auth'

/**
 * POST /api/cron/flow-jobs — drains `flow_scheduled_jobs` (migration
 * 061: the `wait` / `schedule_template` node types' delayed sends).
 * Separate from /api/cron/flows (which only sweeps stale active
 * runs) because this one needs a tight cadence — a `wait { minutes:
 * 5 }` step is pointless on the existing flows sweep's 15-minute
 * schedule. See scripts/ops/setup-cron.sql for the actual interval.
 */
export async function POST(request: Request) {
  if (!process.env.CRON_SECRET && !process.env.AUTOMATION_CRON_SECRET) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (!checkCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const startedAt = new Date().toISOString()
  console.log(`[cron:flow-jobs] start ${startedAt}`)
  try {
    const result = await runFlowScheduledJobsCron()
    console.log(`[cron:flow-jobs] done ${new Date().toISOString()}`, result)
    return NextResponse.json(result)
  } catch (error) {
    console.error(`[cron:flow-jobs] failed ${new Date().toISOString()}`, error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Cron run failed' }, { status: 500 })
  }
}
