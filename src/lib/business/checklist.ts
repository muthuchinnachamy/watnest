import type { SupabaseClient } from '@supabase/supabase-js'
import { isConnectedStatus } from '@/lib/whatsapp/account-resolver'

export type ChecklistItemKey =
  | 'owner_invite_accepted'
  | 'whatsapp_connected'
  | 'payment_method_added'
  | 'templates_approved'
  | 'contacts_imported'
  | 'qr_downloaded'
  | 'first_broadcast_sent'
  | 'staff_added'

export interface OnboardingChecklistItem {
  key: ChecklistItemKey
  label: string
  done: boolean
  /** Doesn't count toward the progress % — staff isn't required to onboard. */
  optional?: boolean
  /** True once this item is no longer auto-computed — set by an admin via
   *  business_checklist_overrides (migration 056), e.g. "payment method
   *  added in Meta", which nothing in this app can observe on its own. */
  manual?: boolean
  note?: string | null
}

export interface ChecklistOverride {
  done: boolean
  note: string | null
}

export interface OnboardingChecklistSignals {
  ownerInviteAccepted: boolean
  numberConnected: boolean
  approvedTemplateCount: number
  contactsCount: number
  qrDownloaded: boolean
  broadcastCount: number
  staffCount: number
  /** Manual ticks keyed by item — only 'payment_method_added' has no
   *  other source of truth, but any item can be overridden. */
  overrides: Partial<Record<ChecklistItemKey, ChecklistOverride>>
}

/** Pure checklist builder (P0 admin/client management Part H item 2).
 *  An override always wins over the auto-computed signal — an admin's
 *  manual tick (or un-tick, with a note) is the final word. */
export function buildOnboardingChecklist(signals: OnboardingChecklistSignals): OnboardingChecklistItem[] {
  const base: Omit<OnboardingChecklistItem, 'done' | 'note'>[] = [
    { key: 'owner_invite_accepted', label: 'Owner accepted invite' },
    { key: 'whatsapp_connected', label: 'WhatsApp connected' },
    { key: 'payment_method_added', label: 'Payment method added in Meta', manual: true },
    { key: 'templates_approved', label: 'Templates approved' },
    { key: 'contacts_imported', label: 'Contacts imported (10+)' },
    { key: 'qr_downloaded', label: 'Opt-in QR downloaded' },
    { key: 'first_broadcast_sent', label: 'First broadcast sent' },
    { key: 'staff_added', label: 'Staff added', optional: true },
  ]

  const auto: Record<ChecklistItemKey, boolean> = {
    owner_invite_accepted: signals.ownerInviteAccepted,
    whatsapp_connected: signals.numberConnected,
    payment_method_added: false,
    templates_approved: signals.approvedTemplateCount >= 1,
    contacts_imported: signals.contactsCount >= 10,
    qr_downloaded: signals.qrDownloaded,
    first_broadcast_sent: signals.broadcastCount > 0,
    staff_added: signals.staffCount > 0,
  }

  return base.map((item) => {
    const override = signals.overrides[item.key]
    return {
      ...item,
      done: override ? override.done : auto[item.key],
      note: override?.note ?? null,
    }
  })
}

/** Of the 8 items, 7 count toward progress % — staff_added is optional. */
export function checklistProgressPercent(items: OnboardingChecklistItem[]): number {
  const counted = items.filter((i) => !i.optional)
  if (counted.length === 0) return 0
  return Math.round((counted.filter((i) => i.done).length / counted.length) * 100)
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
): Promise<OnboardingChecklistSignals> {
  const { data: account } = await db
    .from('whatsapp_accounts')
    .select('status, waba_id')
    .eq('business_id', businessId)
    .eq('is_default', true)
    .maybeSingle()

  const wabaId = (account as { waba_id: string | null } | null)?.waba_id ?? null

  const [
    { data: business },
    { data: ownerInvites },
    { count: approvedTemplateCount },
    { count: contactsCount },
    { count: broadcastCount },
    { count: staffCount },
    { data: overrideRows },
  ] = await Promise.all([
    db.from('businesses').select('qr_downloaded_at').eq('id', businessId).maybeSingle(),
    db.from('business_invites').select('status').eq('business_id', businessId).eq('role', 'owner'),
    wabaId
      ? db
          .from('message_templates')
          .select('id', { count: 'exact', head: true })
          .eq('waba_id', wabaId)
          .eq('status', 'Approved')
      : Promise.resolve({ count: 0 }),
    db.from('contacts').select('id', { count: 'exact', head: true }).eq('business_id', businessId),
    db
      .from('broadcasts')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', businessId)
      .eq('status', 'sent'),
    db
      .from('business_users')
      .select('user_id', { count: 'exact', head: true })
      .eq('business_id', businessId)
      .eq('role', 'staff'),
    db.from('business_checklist_overrides').select('item_key, done, note').eq('business_id', businessId),
  ])

  const overrides: OnboardingChecklistSignals['overrides'] = {}
  for (const row of overrideRows ?? []) {
    overrides[row.item_key as ChecklistItemKey] = { done: row.done as boolean, note: (row.note as string | null) ?? null }
  }

  // Pre-invite-system businesses (created before migration 026) have
  // no business_invites row at all — their owner plainly already has
  // access, so treat "no invite row exists" the same as "accepted".
  const ownerInviteAccepted =
    (ownerInvites ?? []).length === 0 || (ownerInvites ?? []).some((inv) => inv.status === 'accepted')

  return {
    ownerInviteAccepted,
    numberConnected: isConnectedStatus((account as { status: string } | null)?.status),
    approvedTemplateCount: approvedTemplateCount ?? 0,
    contactsCount: contactsCount ?? 0,
    qrDownloaded: !!(business as { qr_downloaded_at: string | null } | null)?.qr_downloaded_at,
    broadcastCount: broadcastCount ?? 0,
    staffCount: staffCount ?? 0,
    overrides,
  }
}
