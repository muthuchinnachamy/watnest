import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { checkCronSecret } from '@/lib/cron-auth'
import { can, type BusinessPlanContext } from '@/lib/plans/features'
import { monthlyPeriod, weeklyPeriod, type Period } from '@/lib/reports/period'
import { sendResultsSummary } from '@/lib/reports/send-summary'

/**
 * T9 item 3. Hit on a schedule (same x-cron-secret convention as
 * automations/cron and flows/cron) — meant to run daily; it only
 * does anything on the 1st of the month (IST) and on Mondays (IST),
 * which is what actually gates the monthly vs weekly runs, not the
 * schedule itself. Monthly runs for every non-paused business
 * (Starter already has `monthly_report`); weekly only for businesses
 * where `can(..., 'weekly_whatsapp_report')` holds (Growth/Pro, or
 * during an active trial — M1-5's trial bump).
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET && !process.env.AUTOMATION_CRON_SECRET) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (!checkCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const db = supabaseAdmin()
  const now = new Date()
  const istNow = new Date(now.getTime() + 5.5 * 60 * 60 * 1000)
  const istDayOfMonth = istNow.getUTCDate()
  const istWeekday = istNow.getUTCDay() // 0=Sun..6=Sat

  const runMonthly = istDayOfMonth === 1
  const runWeekly = istWeekday === 1 // Monday

  if (!runMonthly && !runWeekly) {
    return NextResponse.json({ ran: false })
  }

  const { data: businesses, error } = await db
    .from('businesses')
    .select('id, plan, status, trial_ends_at')
    .neq('status', 'paused')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  type BusinessRow = BusinessPlanContext & { id: string }

  async function runPeriod(period: Period, feature: 'monthly_report' | 'weekly_whatsapp_report') {
    let sent = 0
    let skipped = 0
    let failed = 0
    for (const biz of (businesses ?? []) as BusinessRow[]) {
      if (!can(biz, feature, now)) continue
      const outcome = await sendResultsSummary(db, { businessId: biz.id, period })
      if (outcome.status === 'sent') sent++
      else if (outcome.status === 'skipped') skipped++
      else failed++
    }
    return { sent, skipped, failed }
  }

  const result: Record<string, unknown> = { ran: true }
  if (runMonthly) {
    result.monthly = await runPeriod(monthlyPeriod(now, 1), 'monthly_report')
  }
  if (runWeekly) {
    result.weekly = await runPeriod(weeklyPeriod(now, 1), 'weekly_whatsapp_report')
  }

  return NextResponse.json(result)
}
