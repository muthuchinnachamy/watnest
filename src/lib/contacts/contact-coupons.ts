import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizePhone } from '@/lib/whatsapp/phone-utils'
import type { WelcomeOfferType } from '@/lib/business/offers'

/**
 * Validity (M1-3 minimal slice) + /redeem lookup for the welcome
 * coupon issued by the QR opt-in flow (src/lib/contacts/qr-optin-webhook.ts).
 * contact_coupons.code only ever stores the random digits (e.g.
 * "4821") — the business-wide prefix ("WELCOME") the customer actually
 * sees is a separate consent_settings field, never persisted per
 * coupon row — so lookups below match on the digits after the last
 * hyphen, not the full "PREFIX-1234" string.
 */

const COUPON_SELECT =
  'id, code, amount, type, expires_at, created_at, redeemed_at, redeemed_by, contact:contacts(id, name, phone), redeemer:profiles(full_name)'

export interface ContactCouponRecord {
  id: string
  code: string
  amount: number
  type: WelcomeOfferType
  expires_at: string | null
  created_at: string
  redeemed_at: string | null
  redeemed_by: string | null
  contact?: { id: string; name: string | null; phone: string } | null
  /** Joined off redeemed_by (profiles.full_name) — the staff member
   *  who redeemed it, for "Already redeemed ... by <name>" in /redeem. */
  redeemer?: { full_name: string | null } | null
}

export function isCouponExpired(expiresAt: string | null, now: Date = new Date()): boolean {
  if (!expiresAt) return false
  return now.getTime() > new Date(expiresAt).getTime()
}

/** "DD Mon" — e.g. "5 Dec". Used both in the coupon reply ("Valid
 *  till 5 Dec") and /redeem's rejection message ("Expired on 5 Dec"). */
export function formatValidTill(iso: string, lang: 'en' | 'ta' = 'en'): string {
  return new Date(iso).toLocaleDateString(lang === 'ta' ? 'ta-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
  })
}

/** A code looks like "<anything>-<digits>" — anything else is
 *  searched as a phone number instead, mirroring
 *  src/lib/broadcasts/button-actions.ts's looksLikeCode. */
function looksLikeCouponCode(query: string): boolean {
  return /^[a-z0-9]+-\d{1,6}$/i.test(query.trim())
}

export async function findContactCouponsByCodeOrPhone(
  db: SupabaseClient,
  userId: string,
  query: string,
): Promise<ContactCouponRecord[]> {
  const trimmed = query.trim()
  if (!trimmed) return []

  if (looksLikeCouponCode(trimmed)) {
    const code = trimmed.split('-').pop()!
    const { data } = await db.from('contact_coupons').select(COUPON_SELECT).eq('user_id', userId).eq('code', code)
    return (data as ContactCouponRecord[] | null) ?? []
  }

  const digits = normalizePhone(trimmed)
  if (!digits) return []
  const { data: contacts } = await db
    .from('contacts')
    .select('id')
    .eq('user_id', userId)
    .ilike('phone', `%${digits}%`)
  const contactIds = ((contacts as { id: string }[] | null) ?? []).map((c) => c.id)
  if (contactIds.length === 0) return []

  const { data } = await db
    .from('contact_coupons')
    .select(COUPON_SELECT)
    .eq('user_id', userId)
    .in('contact_id', contactIds)
  return (data as ContactCouponRecord[] | null) ?? []
}

export interface MarkCouponRedeemedArgs {
  id: string
  redeemedBy?: string | null
  now?: Date
}

export interface MarkCouponRedeemedResult {
  /** False when the row was already redeemed — no second redemption
   *  happened. The `.is('redeemed_at', null)` filter below makes this
   *  check-and-set atomic at the database level, same pattern as
   *  src/lib/broadcasts/button-actions.ts's markRedeemed. */
  updated: boolean
  coupon?: ContactCouponRecord
}

export async function markCouponRedeemed(
  db: SupabaseClient,
  args: MarkCouponRedeemedArgs,
): Promise<MarkCouponRedeemedResult> {
  const { id, redeemedBy, now = new Date() } = args

  const { data, error } = await db
    .from('contact_coupons')
    .update({ redeemed_at: now.toISOString(), redeemed_by: redeemedBy ?? null })
    .eq('id', id)
    .is('redeemed_at', null)
    .select(COUPON_SELECT)
    .maybeSingle()

  if (error) throw new Error(`Failed to mark coupon redeemed: ${error.message}`)
  if (!data) return { updated: false }
  return { updated: true, coupon: data as unknown as ContactCouponRecord }
}
