import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveBusinessIdForOwner } from '@/lib/business/access'
import { buildQrLink } from '@/lib/business/offers'

/**
 * Resolves who, if anyone, owns a given "OFFERS #<tag>" tag — qr_tag
 * is globally unique across every business's consent_settings row
 * (migration 027), so this lookup is a single query plus the same
 * user_id -> business_id translation the Offers API uses in reverse
 * (src/lib/business/access.ts's resolveOwnerUserId).
 */
export interface QrTagOwner {
  userId: string
  businessId: string
  businessName: string
  /** Digits-only, matching buildQrLink's wa.me convention. Null when
   *  the business has no default WhatsApp number connected yet. */
  displayPhoneDigits: string | null
}

export async function findQrTagOwner(db: SupabaseClient, tag: string): Promise<QrTagOwner | null> {
  const { data: settingsRow } = await db
    .from('consent_settings')
    .select('user_id')
    .eq('qr_tag', tag)
    .maybeSingle()
  const ownerUserId = (settingsRow as { user_id: string } | null)?.user_id
  if (!ownerUserId) return null

  const businessId = await resolveBusinessIdForOwner(db, ownerUserId)
  if (!businessId) return null

  const { data: business } = await db.from('businesses').select('name').eq('id', businessId).maybeSingle()
  const { data: account } = await db
    .from('whatsapp_accounts')
    .select('display_phone')
    .eq('business_id', businessId)
    .eq('is_default', true)
    .maybeSingle()

  return {
    userId: ownerUserId,
    businessId,
    businessName: (business as { name: string } | null)?.name || 'this business',
    displayPhoneDigits: (account as { display_phone: string | null } | null)?.display_phone?.replace(/\D/g, '') || null,
  }
}

/** Sent instead of opting the contact in when "OFFERS #<tag>" belongs
 *  to a different business than the one that received it — no opt-in,
 *  no coupon, just a pointer to where that tag actually works. */
export function buildForeignTagReplyText(
  owner: Pick<QrTagOwner, 'businessName' | 'displayPhoneDigits'>,
  tag: string,
): string {
  if (!owner.displayPhoneDigits) {
    return `This code is for ${owner.businessName}.`
  }
  return `This code is for ${owner.businessName}. Please message them here: ${buildQrLink(owner.displayPhoneDigits, tag)}`
}
