import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'
import { monthlyPeriod, weeklyPeriod } from '@/lib/reports/period'
import { sendResultsSummary } from '@/lib/reports/send-summary'

const bodySchema = z.object({ periodType: z.enum(['monthly', 'weekly']).default('monthly') })

/**
 * POST /api/admin/businesses/[id]/send-report-summary — T9 item 3's
 * "Send summary now" button for platform admins to test the
 * results_summary_v1 flow without waiting for the cron. Runs the
 * exact same sendResultsSummary() path the cron uses, for the same
 * "previous month" / "previous week" period — so it's still subject
 * to the report_runs unique key (a second click for the same
 * business+period returns the already-sent/skipped outcome, it
 * doesn't force a duplicate send).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: businessId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !isPlatformAdminEmail(user.email)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => ({})))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }

  const now = new Date()
  const period = parsed.data.periodType === 'monthly' ? monthlyPeriod(now, 1) : weeklyPeriod(now, 1)

  const db = supabaseAdmin()
  const outcome = await sendResultsSummary(db, { businessId, period })

  await db.from('audit_log').insert({
    admin_user_id: user.id,
    admin_email: user.email,
    action: 'admin_sent_report_summary',
    target_business_id: businessId,
    metadata: { periodType: parsed.data.periodType, periodLabel: period.label, outcome },
  })

  return NextResponse.json({ outcome, period: { type: period.type, label: period.label } })
}
