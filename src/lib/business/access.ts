import type { SupabaseClient } from '@supabase/supabase-js'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'
import { can, type Action, type BusinessRole } from '@/lib/auth/permissions'

export interface BusinessAccessCaller {
  userId: string
  businessId: string
  isPlatformAdmin: boolean
}

export interface BusinessRoleCaller extends BusinessAccessCaller {
  /** null only for a platform admin with no business_users row of
   *  their own (they passed requestedBusinessId explicitly). */
  role: BusinessRole | null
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
 * RBAC v2: like requireBusinessAccess, but resolves (and returns) the
 * caller's actual role instead of only ever accepting 'owner' — the
 * decision of who may do what belongs to `can()`, not to this lookup.
 * A platform admin still bypasses with an explicit requestedBusinessId
 * (role: null); omitting it with no business_users row of their own
 * still returns null, same as before.
 */
export async function requireBusinessRoleAccess(
  db: SupabaseClient,
  user: { id: string; email?: string | null | undefined },
  requestedBusinessId?: string | null,
): Promise<BusinessRoleCaller | null> {
  const admin = isPlatformAdminEmail(user.email)

  if (requestedBusinessId) {
    if (admin) {
      return { userId: user.id, businessId: requestedBusinessId, isPlatformAdmin: true, role: null }
    }
    const { data } = await db
      .from('business_users')
      .select('role')
      .eq('user_id', user.id)
      .eq('business_id', requestedBusinessId)
      .maybeSingle()
    if (!data) return null
    return {
      userId: user.id,
      businessId: requestedBusinessId,
      isPlatformAdmin: false,
      role: (data as { role: BusinessRole }).role,
    }
  }

  const { data: own } = await db
    .from('business_users')
    .select('business_id, role')
    .eq('user_id', user.id)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (own) {
    const row = own as { business_id: string; role: BusinessRole }
    return { userId: user.id, businessId: row.business_id, isPlatformAdmin: admin, role: row.role }
  }

  return null
}

/**
 * RBAC v2: the one gate new API routes should call instead of
 * re-deriving an owner/manager check by hand — resolves the caller via
 * requireBusinessRoleAccess, then checks `action` against the single
 * matrix in src/lib/auth/permissions.ts. A platform admin bypasses via
 * the same existing admin path requireBusinessRoleAccess already
 * grants them (explicit businessId only), never through `can()`.
 */
export async function requireAction(
  db: SupabaseClient,
  user: { id: string; email?: string | null | undefined },
  action: Action,
  requestedBusinessId?: string | null,
): Promise<BusinessRoleCaller | null> {
  const caller = await requireBusinessRoleAccess(db, user, requestedBusinessId)
  if (!caller) return null
  if (caller.isPlatformAdmin) return caller
  if (!can(caller.role, action)) return null
  return caller
}

/**
 * P0 admin/client management Part B: one helper for "is this business
 * allowed to do anything right now", shared by every write API, the
 * broadcast worker, the cron jobs and the flow/webhook auto-reply
 * dispatch — so a suspended/archived business is cut off everywhere
 * in one place instead of route-by-route. 'trial' and 'active' both
 * count as active (trial_ends_at is respected for display only, not
 * auto-suspension, per the P0 decision — no cron flips a trial to
 * suspended yet). Fails closed: a business row that's gone missing
 * entirely is not active.
 */
export async function assertBusinessActive(db: SupabaseClient, businessId: string): Promise<boolean> {
  const { data } = await db.from('businesses').select('status').eq('id', businessId).maybeSingle()
  const status = (data as { status?: string } | null)?.status
  return status === 'trial' || status === 'active'
}

