import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import type { BusinessPlanContext } from '@/lib/plans/features'
import type { BusinessRole } from '@/lib/auth/permissions'

/**
 * The caller's own business, only if they're its owner — staff can't
 * manage staff. Shared by every /api/business/staff* route (invite,
 * remove, role-change, resend, revoke — P0 admin/client management
 * Part C) so the "owner of their own business, nothing else" check
 * lives in one place.
 */
export async function requireOwnBusiness(): Promise<{ userId: string; businessId: string; email: string | null } | null> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null

  const { data: membership } = await supabase
    .from('business_users')
    .select('business_id, role')
    .eq('user_id', user.id)
    .eq('role', 'owner')
    .maybeSingle()
  if (!membership) return null

  return { userId: user.id, businessId: membership.business_id as string, email: user.email ?? null }
}

/**
 * RBAC v2: like requireOwnBusiness, but resolves the caller's actual
 * role (owner/manager/staff) instead of only ever accepting 'owner' —
 * callers gate the specific action with `can()` from
 * src/lib/auth/permissions.ts. Used by the /api/business/staff*
 * routes now that a manager can also invite/remove staff.
 */
export async function requireBusinessRole(): Promise<{
  userId: string
  businessId: string
  email: string | null
  role: BusinessRole
} | null> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null

  const { data: membership } = await supabase
    .from('business_users')
    .select('business_id, role')
    .eq('user_id', user.id)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (!membership) return null

  return {
    userId: user.id,
    businessId: membership.business_id as string,
    email: user.email ?? null,
    role: membership.role as BusinessRole,
  }
}

export async function loadPlanContext(db: SupabaseClient, businessId: string): Promise<BusinessPlanContext> {
  const { data: biz } = await db.from('businesses').select('plan, status, trial_ends_at').eq('id', businessId).single()
  return biz as BusinessPlanContext
}
