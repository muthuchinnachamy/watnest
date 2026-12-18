import { NextResponse } from 'next/server'
import { runAutomationsCron } from '@/lib/automations/engine'
import { checkCronSecret } from '@/lib/cron-auth'

/**
 * Drain due `automation_pending_executions` rows. Meant to be hit
 * on a schedule (Vercel Cron / external pinger) — requires a shared
 * secret via the `x-cron-secret` header matching `CRON_SECRET` (see
 * README's "Background jobs" section — the same secret protects this,
 * flows/cron, and the broadcast worker).
 *
 * Kept as a GET alias of POST /api/cron/automations (the newer,
 * canonical path pg_cron schedules — see supabase/migrations/045)
 * for any already-configured external pinger that still points here.
 * Both call the exact same runAutomationsCron loop.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET && !process.env.AUTOMATION_CRON_SECRET) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (!checkCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    return NextResponse.json(await runAutomationsCron())
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Cron run failed' }, { status: 500 })
  }
}
