import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import type { BusinessPlanContext } from '@/lib/plans/features'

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

export async function loadPlanContext(db: SupabaseClient, businessId: string): Promise<BusinessPlanContext> {
  const { data: biz } = await db.from('businesses').select('plan, status, trial_ends_at').eq('id', businessId).single()
  return biz as BusinessPlanContext
}
