import type { SupabaseClient } from '@supabase/supabase-js';
import { can, type BusinessRole } from '@/lib/auth/permissions';

export type { BusinessRole } from '@/lib/auth/permissions';

/**
 * Owner and manager can open Settings; staff can't (RBAC v2's
 * `business.settings` action — src/lib/auth/permissions.ts is the
 * single matrix). Kept as a pure function so the same rule drives
 * both the settings page UI and any future API-side check.
 */
export function canAccessSettings(role: BusinessRole | null | undefined): boolean {
  return can(role, 'business.settings');
}

export function isOwner(role: BusinessRole | null | undefined): boolean {
  return role === 'owner';
}

export function isStaff(role: BusinessRole | null | undefined): boolean {
  return role === 'staff';
}

/**
 * P0 admin/client management Part C: "a business must always have at
 * least one owner" — shared by remove-member and role-change so the
 * invariant is checked identically in both places instead of
 * re-deriving it per route.
 */
export async function countOwners(db: SupabaseClient, businessId: string): Promise<number> {
  const { count } = await db
    .from('business_users')
    .select('user_id', { count: 'exact', head: true })
    .eq('business_id', businessId)
    .eq('role', 'owner');
  return count ?? 0;
}
