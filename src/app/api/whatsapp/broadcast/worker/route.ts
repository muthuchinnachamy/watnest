import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/broadcasts/admin-client'
import { runWorkerCycle } from '@/lib/broadcasts/worker'
import { checkCronSecret } from '@/lib/cron-auth'

/**
 * Drains due broadcast_recipients rows (T6) — the replacement for the
 * old synchronous send loop that used to live in
 * src/app/api/whatsapp/broadcast/route.ts. That route now only queues
 * rows; this is what actually calls Meta, on a schedule.
 *
 * Meant to be hit roughly once a minute by an external pinger — see
 * README's "Background jobs" section for cron-job.org / GitHub
 * Actions / Hostinger cron setup. Protected by the same `CRON_SECRET`
 * shared with automations/cron and flows/cron (src/lib/cron-auth.ts).
 *
 * POST (not GET) — this one does real work with side effects (sends
 * WhatsApp messages), where automations/flows cron routes merely
 * sweep/advance internal state; POST better signals "this does
 * something" and avoids it being prefetched or crawled.
 */
export async function POST(request: Request) {
  if (!process.env.CRON_SECRET && !process.env.AUTOMATION_CRON_SECRET) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (!checkCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const summary = await runWorkerCycle(supabaseAdmin())
    return NextResponse.json(summary)
  } catch (error) {
    console.error('[broadcast-worker] cycle failed:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Worker cycle failed' },
      { status: 500 },
    )
  }
}
