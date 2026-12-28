import { can, type BusinessRole } from '@/lib/auth/permissions';

/**
 * RBAC v2 inbox assignment visibility (businesses.staff_see_all_chats,
 * migration 059). conversations RLS stays membership-only — this is
 * an application-level filter, applied on top of it, not a replacement
 * for it.
 *
 * Returns a Supabase `.or()` filter string restricting a 'staff'
 * viewer (when the business has staff_see_all_chats=false) to
 * conversations assigned to them or unassigned, or null when no
 * restriction applies (every other role/case sees everything RLS
 * already allows).
 */
export function buildAssignmentVisibilityFilter(
  role: BusinessRole | null | undefined,
  staffSeeAllChats: boolean,
  userId: string | null | undefined,
): string | null {
  if (role !== 'staff' || !userId) return null;
  if (can('staff', 'inbox.view_all', { staffSeeAllChats })) return null;
  return `assigned_agent_id.is.null,assigned_agent_id.eq.${userId}`;
}
