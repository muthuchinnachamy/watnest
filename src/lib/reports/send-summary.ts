import type { SupabaseClient } from '@supabase/supabase-js'
import { getReportMetrics, hasReportActivity } from './metrics'
import { getReportsSenderBusinessId } from './reports-sender'
import { getWhatsAppClient } from '@/lib/whatsapp/account-resolver'
import { sendTemplateMessage } from '@/lib/whatsapp/meta-api'
import { sendTemplateWithFallbacks } from '@/lib/broadcasts/template-send'
import { RESULTS_SUMMARY_TEMPLATE } from '@/lib/whatsapp/templates'
import { sanitizePhoneForMeta } from '@/lib/whatsapp/phone-utils'
import { can, type BusinessPlanContext } from '@/lib/plans/features'
import { monthlyPeriod, weeklyPeriod, type Period } from './period'

export interface SendResultsSummaryArgs {
  businessId: string
  period: Period
}

export type SendResultsSummaryOutcome =
  | { status: 'sent'; whatsappMessageId: string }
  | { status: 'skipped'; reason: string }
  | { status: 'failed'; reason: string }

/**
 * T9 item 3. "Claims" the business+period in report_runs first (the
 * UNIQUE constraint from migration 032 is the idempotency guard — a
 * 23505 means another cron tick, or the admin "Send summary now"
 * button, already ran this exact business+period), then computes
 * metrics, skips on no activity, and sends results_summary_v1 from
 * Watnest's own number (WATNEST_REPORTS_BUSINESS_ID) to the business
 * owner's phone. Never throws — every failure path updates report_runs
 * and returns a typed outcome so the cron can continue to the next
 * business.
 */
export async function sendResultsSummary(
  db: SupabaseClient,
  args: SendResultsSummaryArgs,
): Promise<SendResultsSummaryOutcome> {
  const { businessId, period } = args

  const { data: claimed, error: claimError } = await db
    .from('report_runs')
    .insert({
      business_id: businessId,
      period_type: period.type,
      period_start: period.periodStartDate,
      period_end: period.periodEndDate,
      status: 'pending',
    })
    .select('id')
    .maybeSingle()

  if (claimError) {
    if ((claimError as { code?: string }).code === '23505') {
      return { status: 'skipped', reason: 'already_run' }
    }
    return { status: 'failed', reason: claimError.message }
  }
  const runId = (claimed as { id: string } | null)?.id
  if (!runId) {
    return { status: 'failed', reason: 'claim_failed' }
  }

  async function finish(
    status: 'sent' | 'skipped' | 'failed',
    fields: Record<string, unknown> = {},
  ): Promise<void> {
    await db
      .from('report_runs')
      .update({ status, updated_at: new Date().toISOString(), ...fields })
      .eq('id', runId)
  }

  const { data: ownerRow } = await db
    .from('business_users')
    .select('user_id')
    .eq('business_id', businessId)
    .eq('role', 'owner')
    .maybeSingle()
  const ownerUserId = (ownerRow as { user_id: string } | null)?.user_id
  if (!ownerUserId) {
    await finish('failed', { reason: 'no_owner' })
    return { status: 'failed', reason: 'no_owner' }
  }

  const { data: business } = await db
    .from('businesses')
    .select('name, owner_phone')
    .eq('id', businessId)
    .maybeSingle()
  const biz = business as { name: string; owner_phone: string | null } | null
  if (!biz?.owner_phone) {
    await finish('failed', { reason: 'no_owner_phone' })
    return { status: 'failed', reason: 'no_owner_phone' }
  }

  const { data: profile } = await db.from('profiles').select('full_name').eq('user_id', ownerUserId).maybeSingle()
  const ownerName = (profile as { full_name: string | null } | null)?.full_name ?? 'there'

  const metrics = await getReportMetrics(db, businessId, period.start, period.end)
  if (!hasReportActivity(metrics)) {
    await finish('skipped', { reason: 'no_activity' })
    return { status: 'skipped', reason: 'no_activity' }
  }

  const senderBusinessId = getReportsSenderBusinessId()
  if (!senderBusinessId) {
    await finish('failed', { reason: 'no_sender_business_configured' })
    return { status: 'failed', reason: 'no_sender_business_configured' }
  }

  const reportUrl = `${process.env.NEXT_PUBLIC_SITE_URL ?? ''}/reports`
  const totalClaims = metrics.coupons.welcomeIssued + metrics.coupons.claimIssued
  const totalRedeemed = metrics.coupons.welcomeRedeemed + metrics.coupons.claimRedeemed

  try {
    const client = await getWhatsAppClient(db, { businessId: senderBusinessId })
    const result = await sendTemplateWithFallbacks(
      {
        phoneNumberId: client.phoneNumberId,
        accessToken: client.token,
        to: sanitizePhoneForMeta(biz.owner_phone),
        templateName: RESULTS_SUMMARY_TEMPLATE.name,
        language: RESULTS_SUMMARY_TEMPLATE.language,
        params: [
          ownerName,
          biz.name,
          period.label,
          String(metrics.optIns.total),
          String(metrics.broadcasts.count),
          String(totalClaims),
          String(totalRedeemed),
          reportUrl,
        ],
      },
      { send: (a) => sendTemplateMessage(a) },
    )
    await finish('sent', { whatsapp_message_id: result.messageId })
    return { status: 'sent', whatsappMessageId: result.messageId }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await finish('failed', { reason: message })
    return { status: 'failed', reason: message }
  }
}

/**
 * Cron job: T9 item 3. Shared by the legacy GET /api/reports/cron
 * route and the newer POST /api/cron/reports route so both call the
 * exact same gating + fan-out instead of drifting. Meant to run
 * daily; it only does anything on the 1st of the month (IST) and on
 * Mondays (IST), which is what actually gates the monthly vs weekly
 * runs, not the schedule itself. Monthly runs for every non-paused
 * business (Starter already has `monthly_report`); weekly only for
 * businesses where `can(..., 'weekly_whatsapp_report')` holds
 * (Growth/Pro, or during an active trial — M1-5's trial bump).
 */
export async function runReportsCron(db: SupabaseClient, now: Date = new Date()): Promise<Record<string, unknown>> {
  const istNow = new Date(now.getTime() + 5.5 * 60 * 60 * 1000)
  const istDayOfMonth = istNow.getUTCDate()
  const istWeekday = istNow.getUTCDay() // 0=Sun..6=Sat

  const runMonthly = istDayOfMonth === 1
  const runWeekly = istWeekday === 1 // Monday

  if (!runMonthly && !runWeekly) return { ran: false }

  // 'suspended'/'archived' businesses get no report — same statuses
  // assertBusinessActive treats as inactive (migration 049 renamed
  // 'paused' to 'suspended' and added 'archived').
  const { data: businesses, error } = await db
    .from('businesses')
    .select('id, plan, status, trial_ends_at')
    .in('status', ['trial', 'active'])
  if (error) throw new Error(error.message)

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
  if (runMonthly) result.monthly = await runPeriod(monthlyPeriod(now, 1), 'monthly_report')
  if (runWeekly) result.weekly = await runPeriod(weeklyPeriod(now, 1), 'weekly_whatsapp_report')
  return result
}
