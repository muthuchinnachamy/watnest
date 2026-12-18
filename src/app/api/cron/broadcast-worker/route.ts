import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/broadcasts/admin-client'
import { runWorkerCycle } from '@/lib/broadcasts/worker'
import { checkCronSecret } from '@/lib/cron-auth'

/**
 * POST /api/cron/broadcast-worker — canonical cron namespace (see
 * /api/cron/reports's comment). The legacy POST
 * /api/whatsapp/broadcast/worker stays as a thin alias calling the
 * exact same runWorkerCycle.
 *
 * Two alternative schedulers hit this same route, for two different
 * deployment targets — never run both against the same deployment:
 * on Vercel (serverless, no persistent process), pg_cron calls it
 * once a minute (supabase/bootstrap.md step 5c, 'watnest-broadcast-worker');
 * self-hosted on a VPS instead, deploy/ecosystem.config.js's
 * PM2-managed poller (scripts/broadcast-worker.ts) calls it directly.
 */
export async function POST(request: Request) {
  if (!process.env.CRON_SECRET && !process.env.AUTOMATION_CRON_SECRET) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (!checkCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const startedAt = new Date().toISOString()
  console.log(`[cron:broadcast-worker] start ${startedAt}`)
  try {
    const summary = await runWorkerCycle(supabaseAdmin())
    console.log(`[cron:broadcast-worker] done ${new Date().toISOString()}`, summary)
    return NextResponse.json(summary)
  } catch (error) {
    console.error(`[cron:broadcast-worker] failed ${new Date().toISOString()}`, error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Worker cycle failed' },
      { status: 500 },
    )
  }
}
