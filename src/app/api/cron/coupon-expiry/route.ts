import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { checkCronSecret } from '@/lib/cron-auth'
import { runCouponExpiryCron } from '@/lib/contacts/coupon-expiry'

/**
 * POST /api/cron/coupon-expiry — new job (audit item): marks expired,
 * unredeemed welcome coupons (contact_coupons.expired_marked_at,
 * migration 044) so reporting/ops has a durable signal instead of
 * recomputing expiry from expires_at on every query.
 *
 * Idempotent: the `expired_marked_at IS NULL` guard in
 * runCouponExpiryCron means a retried/duplicate run only ever
 * touches a coupon once.
 */
export async function POST(request: Request) {
  if (!process.env.CRON_SECRET && !process.env.AUTOMATION_CRON_SECRET) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (!checkCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const startedAt = new Date().toISOString()
  console.log(`[cron:coupon-expiry] start ${startedAt}`)
  try {
    const result = await runCouponExpiryCron(supabaseAdmin())
    console.log(`[cron:coupon-expiry] done ${new Date().toISOString()}`, result)
    return NextResponse.json(result)
  } catch (error) {
    console.error(`[cron:coupon-expiry] failed ${new Date().toISOString()}`, error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Cron run failed' }, { status: 500 })
  }
}
