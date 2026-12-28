/**
 * RBAC v2 — single permission matrix. business_users.role (migration
 * 059: 'owner' | 'manager' | 'staff') is the only source of truth for
 * who holds which role; this module is the only place that decides
 * what each role may do. Every API route and every role-conditional
 * UI element should call `can()` instead of comparing role strings
 * directly, so the matrix never drifts between server and client.
 */

export type BusinessRole = 'owner' | 'manager' | 'staff'

export const ACTIONS = [
  'inbox.reply',
  'inbox.view_all',
  'contacts.view',
  'contacts.write',
  'contacts.import',
  'contacts.export',
  'contacts.delete',
  'broadcasts.create_draft',
  'broadcasts.send',
  'templates.manage',
  'offers.manage',
  'coupons.redeem',
  'automations.manage',
  'reports.view',
  'team.manage_staff',
  'team.manage_all',
  'plan.view',
  'billing.manage',
  'whatsapp.connect',
  'business.settings',
] as const

export type Action = (typeof ACTIONS)[number]

/** Actions a manager can't do — owner only. */
const MANAGER_EXCLUDED: ReadonlySet<Action> = new Set<Action>([
  'billing.manage',
  'whatsapp.connect',
  'team.manage_all',
])

/** Everything a staff member gets regardless of business settings. */
const STAFF_ACTIONS: ReadonlySet<Action> = new Set<Action>([
  'inbox.reply',
  'contacts.view',
  'contacts.write',
  'broadcasts.create_draft',
  'coupons.redeem',
])

export interface CanOptions {
  /** businesses.staff_see_all_chats (migration 059). Only consulted
   *  for a 'staff' role checking 'inbox.view_all' — every other
   *  role/action combination ignores it. Defaults to true (the
   *  column's own default) when omitted. */
  staffSeeAllChats?: boolean
}

/**
 * Can `role` perform `action`? Owner can do everything. Manager can
 * do everything except MANAGER_EXCLUDED. Staff gets exactly
 * STAFF_ACTIONS, plus 'inbox.view_all' only when the business hasn't
 * turned staffSeeAllChats off.
 */
export function can(role: BusinessRole | null | undefined, action: Action, options?: CanOptions): boolean {
  if (role === 'owner') return true
  if (role === 'manager') return !MANAGER_EXCLUDED.has(action)
  if (role === 'staff') {
    if (action === 'inbox.view_all') return options?.staffSeeAllChats ?? true
    return STAFF_ACTIONS.has(action)
  }
  return false
}
