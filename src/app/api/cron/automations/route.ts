import { NextResponse } from 'next/server'
import { runAutomationsCron } from '@/lib/automations/engine'
import { checkCronSecret } from '@/lib/cron-auth'

/**
 * POST /api/cron/automations — canonical cron namespace (see
 * /api/cron/reports's comment). The legacy GET /api/automations/cron
 * stays as a thin alias calling the same runAutomationsCron.
 *
 * Idempotent: the claim step inside runAutomationsCron (status
 * 'pending' -> 'running', guarded by `.eq('status', 'pending')`)
 * means an overlapping/retried run never double-processes a row.
 */
export async function POST(request: Request) {
  if (!process.env.CRON_SECRET && !process.env.AUTOMATION_CRON_SECRET) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (!checkCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const startedAt = new Date().toISOString()
  console.log(`[cron:automations] start ${startedAt}`)
  try {
    const result = await runAutomationsCron()
    console.log(`[cron:automations] done ${new Date().toISOString()}`, result)
    return NextResponse.json(result)
  } catch (error) {
    console.error(`[cron:automations] failed ${new Date().toISOString()}`, error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Cron run failed' }, { status: 500 })
  }
}
