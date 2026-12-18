import { NextResponse } from 'next/server'
import { runFlowsCron } from '@/lib/flows/cron'
import { checkCronSecret } from '@/lib/cron-auth'

/**
 * Sweep abandoned active flow runs.
 *
 * Reads each active run's parent-flow `fallback_policy.on_timeout_hours`
 * to compute the staleness cutoff (default 24h), then marks any run
 * past its cutoff as `timed_out`. Writes a matching `flow_run_events`
 * row for the audit trail.
 *
 * Without this sweep, a customer who abandons a flow mid-conversation
 * keeps a row in `idx_one_active_run_per_contact` (the partial unique
 * index on `flow_runs WHERE status='active'`) forever — blocking any
 * new triggers for them. The cron is therefore not optional.
 *
 * Auth: shares `CRON_SECRET` with every other cron-triggered endpoint
 * (automations/cron, the T6 broadcast worker) via src/lib/cron-auth.ts
 * — operators only have one secret to provision. See README's
 * "Background jobs" section. The endpoints stay on separate URLs so
 * one failing doesn't block the others.
 *
 * Kept as a GET alias of POST /api/cron/flows (the newer, canonical
 * path pg_cron schedules — see supabase/migrations/045) for any
 * already-configured external pinger that still points here. Both
 * call the exact same runFlowsCron sweep (src/lib/flows/cron.ts).
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET && !process.env.AUTOMATION_CRON_SECRET) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (!checkCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    return NextResponse.json(await runFlowsCron())
  } catch (error) {
    console.error('[flows-cron] sweep failed:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Cron run failed' }, { status: 500 })
  }
}
