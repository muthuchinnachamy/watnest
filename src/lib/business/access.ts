import type { SupabaseClient } from '@supabase/supabase-js'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'

export interface BusinessAccessCaller {
  userId: string
  businessId: string
  isPlatformAdmin: boolean
}

/**
 * M1-4's "owner + platform admin only" gate for Connect Number and
 * Offers. Mirrors requireOwnBusiness (src/app/api/business/staff/route.ts)
 * for the owner path, and admin/businesses/[id]'s isPlatformAdminEmail
 * check for the admin path — a platform admin has no business_users
 * row of their own (see business-switcher.tsx), so they must pass the
 * target businessId explicitly; an owner may omit it and gets their
 * own business resolved automatically. Staff get neither.
 */
export async function requireBusinessAccess(
  db: SupabaseClient,
  user: { id: string; email?: string | null | undefined },
  requestedBusinessId?: string | null,
): Promise<BusinessAccessCaller | null> {
  const admin = isPlatformAdminEmail(user.email)

  if (requestedBusinessId) {
    if (admin) {
      return { userId: user.id, businessId: requestedBusinessId, isPlatformAdmin: true }
    }
    const { data } = await db
      .from('business_users')
      .select('business_id')
      .eq('user_id', user.id)
      .eq('business_id', requestedBusinessId)
      .eq('role', 'owner')
      .maybeSingle()
    if (!data) return null
    return { userId: user.id, businessId: requestedBusinessId, isPlatformAdmin: false }
  }

  const { data: own } = await db
    .from('business_users')
    .select('business_id')
    .eq('user_id', user.id)
    .eq('role', 'owner')
    .maybeSingle()
  if (own) {
    return { userId: user.id, businessId: (own as { business_id: string }).business_id, isPlatformAdmin: admin }
  }

  return null
}

/**
 * consent_settings (Offers, consent keywords, QR replies) is keyed by
 * the owner's user_id, not business_id — see src/lib/business/offers.ts.
 * A platform admin acting on someone else's business needs this
 * translation; an owner acting on their own already has their userId.
 */
export async function resolveOwnerUserId(db: SupabaseClient, businessId: string): Promise<string | null> {
  const { data } = await db
    .from('business_users')
    .select('user_id')
    .eq('business_id', businessId)
    .eq('role', 'owner')
    .maybeSingle()
  return (data as { user_id: string } | null)?.user_id ?? null
}

/** The reverse of resolveOwnerUserId — given an owner's user_id (e.g.
 *  resolved off a consent_settings row), finds the business they own.
 *  Used by the QR-tag ownership check (src/lib/contacts/qr-tag-routing.ts)
 *  to turn "this tag belongs to consent_settings row with user_id=X"
 *  into an actual business to compare against the receiving one. */
export async function resolveBusinessIdForOwner(db: SupabaseClient, userId: string): Promise<string | null> {
  const { data } = await db
    .from('business_users')
    .select('business_id')
    .eq('user_id', userId)
    .eq('role', 'owner')
    .maybeSingle()
  return (data as { business_id: string } | null)?.business_id ?? null
}
