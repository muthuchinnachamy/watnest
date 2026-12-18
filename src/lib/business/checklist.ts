import type { SupabaseClient } from '@supabase/supabase-js'
import { isConnectedStatus } from '@/lib/whatsapp/account-resolver'

export interface OnboardingChecklistItem {
  key: 'number_connected' | 'templates_approved' | 'opt_ins_50' | 'first_broadcast' | 'offer_set' | 'qr_downloaded'
  label: string
  done: boolean
  /** True for items M1-3/M1-4 will make computable — shown as "coming soon", not a real pending task yet. */
  comingSoon?: boolean
}

export interface OnboardingChecklistSignals {
  numberConnected: boolean
  approvedTemplateCount: number
  optInCount: number
  broadcastCount: number
}

/**
 * Pure checklist builder (M1-2 spec item 6). offer_set and
 * qr_downloaded aren't computable yet — the business-level offer
 * settings and QR-download tracking they depend on are M1-3 work —
 * so they're rendered as "coming soon" rather than invented early.
 */
export function buildOnboardingChecklist(signals: OnboardingChecklistSignals): OnboardingChecklistItem[] {
  return [
    { key: 'number_connected', label: 'WhatsApp number connected', done: signals.numberConnected },
    { key: 'templates_approved', label: 'Templates approved', done: signals.approvedTemplateCount > 0 },
    { key: 'offer_set', label: 'Welcome offer set', done: false, comingSoon: true },
    { key: 'qr_downloaded', label: 'QR code downloaded', done: false, comingSoon: true },
    { key: 'opt_ins_50', label: '50 opt-ins reached', done: signals.optInCount >= 50 },
    { key: 'first_broadcast', label: 'First broadcast sent', done: signals.broadcastCount > 0 },
  ]
}

/**
 * Loads the signals for one business. Takes the caller's own client
 * (service-role for the admin detail route, user-scoped for the
 * owner's own dashboard) rather than owning a singleton — same
 * convention as getWhatsAppClient/getBusinessIdForUser.
 */
export async function loadOnboardingChecklistSignals(
  db: SupabaseClient,
  businessId: string,
  ownerUserId: string,
): Promise<OnboardingChecklistSignals> {
  const { data: account } = await db
    .from('whatsapp_accounts')
    .select('status, waba_id')
    .eq('business_id', businessId)
    .eq('is_default', true)
    .maybeSingle()

  const wabaId = (account as { waba_id: string | null } | null)?.waba_id ?? null

  const [{ count: approvedTemplateCount }, { count: optInCount }, { count: broadcastCount }] = await Promise.all([
    wabaId
      ? db
          .from('message_templates')
          .select('id', { count: 'exact', head: true })
          .eq('waba_id', wabaId)
          .eq('status', 'Approved')
      : Promise.resolve({ count: 0 }),
    db
      .from('contacts')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', ownerUserId)
      .eq('opt_in_status', 'yes'),
    db
      .from('broadcasts')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', ownerUserId)
      .eq('status', 'sent'),
  ])

  return {
    numberConnected: isConnectedStatus((account as { status: string } | null)?.status),
    approvedTemplateCount: approvedTemplateCount ?? 0,
    optInCount: optInCount ?? 0,
    broadcastCount: broadcastCount ?? 0,
  }
}
