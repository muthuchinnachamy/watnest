import type { SupabaseClient } from '@supabase/supabase-js'
import { getReportMetricsForUser, hasReportActivity } from './metrics'
import { getReportsSenderBusinessId } from './reports-sender'
import { getWhatsAppClient } from '@/lib/whatsapp/account-resolver'
import { sendTemplateMessage } from '@/lib/whatsapp/meta-api'
import { sendTemplateWithFallbacks } from '@/lib/broadcasts/template-send'
import { RESULTS_SUMMARY_TEMPLATE } from '@/lib/whatsapp/templates'
import { sanitizePhoneForMeta } from '@/lib/whatsapp/phone-utils'
import type { Period } from './period'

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

  const metrics = await getReportMetricsForUser(db, ownerUserId, period.start, period.end)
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
