import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { checkCronSecret } from '@/lib/cron-auth'
import { cleanupOldAppErrors } from '@/lib/errors/cleanup'

/**
 * POST /api/cron/error-cleanup — P0 admin/client management Part E
 * item 3: keeps app_errors to 30 days. Mirrors
 * src/app/api/cron/coupon-expiry/route.ts's thin-route shape.
 */
export async function POST(request: Request) {
  if (!process.env.CRON_SECRET && !process.env.AUTOMATION_CRON_SECRET) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (!checkCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const startedAt = new Date().toISOString()
  console.log(`[cron:error-cleanup] start ${startedAt}`)
  try {
    const result = await cleanupOldAppErrors(supabaseAdmin())
    console.log(`[cron:error-cleanup] done ${new Date().toISOString()}`, result)
    return NextResponse.json(result)
  } catch (error) {
    console.error(`[cron:error-cleanup] failed ${new Date().toISOString()}`, error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Cron run failed' }, { status: 500 })
  }
}
