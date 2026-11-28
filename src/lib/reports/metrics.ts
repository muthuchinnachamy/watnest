import type { SupabaseClient } from '@supabase/supabase-js'
import { estimateMetaCostInr } from './meta-cost'
import { toDateOnly } from './period'

/**
 * T9 item 1's metrics, for one business and one [start, end) window.
 * contacts/broadcasts/conversations/messages/button_responses/
 * contact_coupons are all `user_id`-scoped, not `business_id`-scoped
 * (CLAUDE.md's Phase 1 note) — so every query here runs against the
 * business owner's user_id, resolved once via business_users.
 * Callers (the /reports API route, the report-summary cron) are
 * themselves responsible for passing a client whose access is
 * already gated correctly (service-role after requireBusinessAccess,
 * same convention as every other admin-elevated read in this repo) —
 * this module does no authorization of its own.
 */

export interface ReportMetrics {
  optIns: { total: number; bySource: Record<string, number> }
  activeContacts: number
  optOuts: number
  broadcasts: {
    count: number
    recipients: number
    sent: number
    delivered: number
    read: number
    failed: number
    topFailureReasons: { reason: string; count: number }[]
  }
  buttonClicks: Record<string, number>
  coupons: {
    welcomeIssued: number
    welcomeRedeemed: number
    welcomeExpired: number
    claimIssued: number
    claimRedeemed: number
    redemptionRatePct: number
  }
  inbox: { inboundMessages: number; conversations: number; medianFirstReplyMinutes: number | null }
  metaCostEstimateInr: number
}

function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

function countBy<T>(rows: T[], key: (r: T) => string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const r of rows) {
    const k = key(r)
    out[k] = (out[k] ?? 0) + 1
  }
  return out
}

/** Resolves the owner's user_id for a business — null if the business has no owner row. */
export async function resolveOwnerUserIdForMetrics(
  db: SupabaseClient,
  businessId: string,
): Promise<string | null> {
  const { data } = await db
    .from('business_users')
    .select('user_id')
    .eq('business_id', businessId)
    .eq('role', 'owner')
    .maybeSingle()
  return (data as { user_id: string } | null)?.user_id ?? null
}

/** The metrics for one business owner's data, over [start, end). */
export async function getReportMetricsForUser(
  db: SupabaseClient,
  ownerUserId: string,
  start: Date,
  end: Date,
): Promise<ReportMetrics> {
  const startIso = start.toISOString()
  const endIso = end.toISOString()

  const { data: newOptInRows } = await db
    .from('contacts')
    .select('opt_in_source, opt_in_channel')
    .eq('user_id', ownerUserId)
    .eq('opt_in_status', 'yes')
    .gte('opt_in_at', startIso)
    .lt('opt_in_at', endIso)
  const optInRows = (newOptInRows ?? []) as { opt_in_source: string | null; opt_in_channel: string | null }[]

  const { data: activeRows } = await db
    .from('contacts')
    .select('id')
    .eq('user_id', ownerUserId)
    .eq('opt_in_status', 'yes')
    .lt('created_at', endIso)

  const { data: optOutRows } = await db
    .from('contacts')
    .select('id')
    .eq('user_id', ownerUserId)
    .eq('opt_in_status', 'no')
    .gte('opt_out_at', startIso)
    .lt('opt_out_at', endIso)

  const { data: broadcastRows } = await db
    .from('broadcasts')
    .select('id, total_recipients, sent_count, delivered_count, read_count, failed_count')
    .eq('user_id', ownerUserId)
    .gte('created_at', startIso)
    .lt('created_at', endIso)
  const broadcasts = (broadcastRows ?? []) as {
    id: string
    total_recipients: number | null
    sent_count: number | null
    delivered_count: number | null
    read_count: number | null
    failed_count: number | null
  }[]
  const broadcastIds = broadcasts.map((b) => b.id)

  let topFailureReasons: { reason: string; count: number }[] = []
  if (broadcastIds.length > 0) {
    const { data: failedRecipientRows } = await db
      .from('broadcast_recipients')
      .select('error_title')
      .in('broadcast_id', broadcastIds)
      .eq('status', 'failed')
    const byReason = countBy(
      (failedRecipientRows ?? []) as { error_title: string | null }[],
      (r) => r.error_title ?? 'Unknown',
    )
    topFailureReasons = Object.entries(byReason)
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 3)
  }

  const { data: buttonResponseRows } = await db
    .from('button_responses')
    .select('action, code, redeemed_at')
    .eq('user_id', ownerUserId)
    .gte('responded_at', startIso)
    .lt('responded_at', endIso)
  const buttonResponses = (buttonResponseRows ?? []) as { action: string; code: string | null; redeemed_at: string | null }[]

  const { data: claimRedeemedRows } = await db
    .from('button_responses')
    .select('id')
    .eq('user_id', ownerUserId)
    .eq('action', 'claim_offer')
    .gte('redeemed_at', startIso)
    .lt('redeemed_at', endIso)

  const { data: welcomeIssuedRows } = await db
    .from('contact_coupons')
    .select('id')
    .eq('user_id', ownerUserId)
    .gte('created_at', startIso)
    .lt('created_at', endIso)

  const { data: welcomeRedeemedRows } = await db
    .from('contact_coupons')
    .select('id')
    .eq('user_id', ownerUserId)
    .gte('redeemed_at', startIso)
    .lt('redeemed_at', endIso)

  const { data: welcomeExpiredRows } = await db
    .from('contact_coupons')
    .select('id')
    .eq('user_id', ownerUserId)
    .is('redeemed_at', null)
    .gte('expires_at', startIso)
    .lt('expires_at', endIso)

  const { data: conversationRows } = await db.from('conversations').select('id').eq('user_id', ownerUserId)
  const conversationIds = new Set(((conversationRows ?? []) as { id: string }[]).map((c) => c.id))

  let inboundMessages = 0
  let conversationsWithActivity = 0
  let medianFirstReplyMinutes: number | null = null
  if (conversationIds.size > 0) {
    const { data: messageRows } = await db
      .from('messages')
      .select('conversation_id, sender_type, created_at')
      .in('conversation_id', [...conversationIds])
      .gte('created_at', startIso)
      .lt('created_at', endIso)
    const messages = (messageRows ?? []) as { conversation_id: string; sender_type: string; created_at: string }[]

    const byConversation = new Map<string, typeof messages>()
    for (const m of messages) {
      const list = byConversation.get(m.conversation_id) ?? []
      list.push(m)
      byConversation.set(m.conversation_id, list)
    }

    inboundMessages = messages.filter((m) => m.sender_type === 'customer').length
    conversationsWithActivity = [...byConversation.values()].filter((list) =>
      list.some((m) => m.sender_type === 'customer'),
    ).length

    const replyMinutes: number[] = []
    for (const list of byConversation.values()) {
      const sorted = [...list].sort((a, b) => a.created_at.localeCompare(b.created_at))
      const firstCustomer = sorted.find((m) => m.sender_type === 'customer')
      if (!firstCustomer) continue
      const firstReply = sorted.find(
        (m) => m.sender_type !== 'customer' && m.created_at > firstCustomer.created_at,
      )
      if (!firstReply) continue
      const minutes = (new Date(firstReply.created_at).getTime() - new Date(firstCustomer.created_at).getTime()) / 60000
      replyMinutes.push(minutes)
    }
    medianFirstReplyMinutes = median(replyMinutes)
  }

  const welcomeIssued = welcomeIssuedRows?.length ?? 0
  const welcomeRedeemed = welcomeRedeemedRows?.length ?? 0
  const claimIssued = buttonResponses.filter((r) => r.action === 'claim_offer' && r.code).length
  const claimRedeemed = claimRedeemedRows?.length ?? 0
  const totalIssued = welcomeIssued + claimIssued
  const totalRedeemed = welcomeRedeemed + claimRedeemed

  const bySource: Record<string, number> = {}
  for (const row of optInRows) {
    const key = row.opt_in_channel ?? row.opt_in_source ?? 'other'
    bySource[key] = (bySource[key] ?? 0) + 1
  }

  const marketingSent = broadcasts.reduce((sum, b) => sum + (b.sent_count ?? 0), 0)

  return {
    optIns: { total: optInRows.length, bySource },
    activeContacts: activeRows?.length ?? 0,
    optOuts: optOutRows?.length ?? 0,
    broadcasts: {
      count: broadcasts.length,
      recipients: broadcasts.reduce((sum, b) => sum + (b.total_recipients ?? 0), 0),
      sent: marketingSent,
      delivered: broadcasts.reduce((sum, b) => sum + (b.delivered_count ?? 0), 0),
      read: broadcasts.reduce((sum, b) => sum + (b.read_count ?? 0), 0),
      failed: broadcasts.reduce((sum, b) => sum + (b.failed_count ?? 0), 0),
      topFailureReasons,
    },
    buttonClicks: countBy(buttonResponses, (r) => r.action),
    coupons: {
      welcomeIssued,
      welcomeRedeemed,
      welcomeExpired: welcomeExpiredRows?.length ?? 0,
      claimIssued,
      claimRedeemed,
      redemptionRatePct: totalIssued === 0 ? 0 : (totalRedeemed / totalIssued) * 100,
    },
    inbox: {
      inboundMessages,
      conversations: conversationsWithActivity,
      medianFirstReplyMinutes,
    },
    // Utility-template cost isn't tracked per business yet (only
    // results_summary_v1 uses UTILITY today, and it's billed to
    // Watnest's own account, not the shop's) — estimate is
    // marketing-only until a per-business utility send is tracked.
    metaCostEstimateInr: estimateMetaCostInr(marketingSent, 0),
  }
}

/** True when a period had nothing worth reporting — the cron's skip signal. */
export function hasReportActivity(m: ReportMetrics): boolean {
  return (
    m.optIns.total > 0 ||
    m.broadcasts.count > 0 ||
    m.inbox.inboundMessages > 0 ||
    m.coupons.welcomeIssued > 0 ||
    m.coupons.claimIssued > 0
  )
}

export interface ReportBroadcastRow {
  id: string
  name: string
  templateName: string
  recipients: number
  delivered: number
  read: number
  clicked: number
  redeemed: number
}

/** T9 item 2's "table: each broadcast in the period" — one row per broadcast, clicked/redeemed from button_responses. */
export async function getReportBroadcastRows(
  db: SupabaseClient,
  ownerUserId: string,
  start: Date,
  end: Date,
): Promise<ReportBroadcastRow[]> {
  const { data: broadcastRows } = await db
    .from('broadcasts')
    .select('id, name, template_name, total_recipients, delivered_count, read_count')
    .eq('user_id', ownerUserId)
    .gte('created_at', start.toISOString())
    .lt('created_at', end.toISOString())
    .order('created_at', { ascending: false })
  const broadcasts = (broadcastRows ?? []) as {
    id: string
    name: string
    template_name: string
    total_recipients: number | null
    delivered_count: number | null
    read_count: number | null
  }[]
  if (broadcasts.length === 0) return []

  const { data: responseRows } = await db
    .from('button_responses')
    .select('broadcast_id, redeemed_at')
    .in('broadcast_id', broadcasts.map((b) => b.id))
  const responses = (responseRows ?? []) as { broadcast_id: string; redeemed_at: string | null }[]
  const clickedByBroadcast = countBy(responses, (r) => r.broadcast_id)
  const redeemedByBroadcast = countBy(responses.filter((r) => r.redeemed_at), (r) => r.broadcast_id)

  return broadcasts.map((b) => ({
    id: b.id,
    name: b.name,
    templateName: b.template_name,
    recipients: b.total_recipients ?? 0,
    delivered: b.delivered_count ?? 0,
    read: b.read_count ?? 0,
    clicked: clickedByBroadcast[b.id] ?? 0,
    redeemed: redeemedByBroadcast[b.id] ?? 0,
  }))
}

/** T9 item 2's "opt-ins per day" line chart — one point per IST calendar day in [start, end). */
export async function getOptInsDailySeries(
  db: SupabaseClient,
  ownerUserId: string,
  start: Date,
  end: Date,
): Promise<{ date: string; count: number }[]> {
  const { data } = await db
    .from('contacts')
    .select('opt_in_at')
    .eq('user_id', ownerUserId)
    .eq('opt_in_status', 'yes')
    .gte('opt_in_at', start.toISOString())
    .lt('opt_in_at', end.toISOString())
  const rows = (data ?? []) as { opt_in_at: string }[]

  const countsByDay = new Map<string, number>()
  for (const r of rows) {
    const day = toDateOnly(new Date(r.opt_in_at))
    countsByDay.set(day, (countsByDay.get(day) ?? 0) + 1)
  }

  const series: { date: string; count: number }[] = []
  for (let cursor = start.getTime(); cursor < end.getTime(); cursor += 24 * 60 * 60 * 1000) {
    const day = toDateOnly(new Date(cursor))
    series.push({ date: day, count: countsByDay.get(day) ?? 0 })
  }
  return series
}

/** business_id -> owner_user_id convenience wrapper for the /reports API route. */
export async function getBusinessReportMetrics(
  db: SupabaseClient,
  businessId: string,
  start: Date,
  end: Date,
): Promise<ReportMetrics | null> {
  const ownerUserId = await resolveOwnerUserIdForMetrics(db, businessId)
  if (!ownerUserId) return null
  return getReportMetricsForUser(db, ownerUserId, start, end)
}
