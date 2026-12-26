/**
 * M1-5 / P0 admin/client management Part D: plan feature flags. Pure
 * logic, no DB/network import, so it's usable from both the UI
 * (hide/lock with an "Upgrade" badge) and API routes (403) without
 * duplicating the plan→feature map.
 *
 * Tier rename (Part D, superseding M1-5's starter/growth/pro):
 * starter→smart, growth→business, pro→pro, and a new entry tier,
 * broadcast, below all three. Existing businesses default to
 * 'business' (migration — see report). The old can()/maxStaff()/
 * canInviteStaff() API keeps its exact shape so no caller needed to
 * change for the rename; new Part D capabilities (contacts limit,
 * auto-reply/flows, offers, catalog, leads) are added alongside it,
 * not instead of it.
 */

export type Plan = 'broadcast' | 'smart' | 'business' | 'pro'
export const PLANS = ['broadcast', 'smart', 'business', 'pro'] as const satisfies readonly Plan[]
export type BusinessStatus = 'trial' | 'active' | 'suspended' | 'archived'

export type Feature =
  | 'inbox'
  | 'contacts'
  | 'broadcasts'
  | 'stop_handling'
  | 'monthly_report'
  | 'claim_codes'
  | 'redemption'
  | 'weekly_whatsapp_report'
  | 'multiple_staff_logins'
  | 'priority_support'
  | 'auto_reply'
  | 'catalog'
  | 'leads'

const PLAN_RANK: Record<Plan, number> = { broadcast: 0, smart: 1, business: 2, pro: 3 }

/**
 * Minimum plan that unlocks each feature. Existing flags carried
 * forward from M1-5 are remapped onto the new tiers (not redefined):
 * claim_codes/redemption are the doc's "offers/coupons QR", which the
 * Part D pricing table puts at business+; weekly_whatsapp_report and
 * multiple_staff_logins move to smart+ (the first tier above the
 * single-user, manual-reply-only broadcast plan). inbox/contacts/
 * broadcasts/stop_handling/monthly_report stay available from the
 * lowest tier up, per the doc's "broadcast: inbox yes, broadcasts +
 * templates yes, reports basic". New Part D flags: auto_reply (smart+,
 * "auto-reply (greeting/menu, keyword replies, away message)"),
 * catalog and leads (business+, "+ ... catalog, leads").
 */
const FEATURE_MIN_PLAN: Record<Feature, Plan> = {
  inbox: 'broadcast',
  contacts: 'broadcast',
  broadcasts: 'broadcast',
  stop_handling: 'broadcast',
  monthly_report: 'broadcast',
  weekly_whatsapp_report: 'smart',
  multiple_staff_logins: 'smart',
  auto_reply: 'smart',
  claim_codes: 'business',
  redemption: 'business',
  catalog: 'business',
  leads: 'business',
  priority_support: 'pro',
}

/** Staff seats beyond the owner. null = unlimited (no tier currently
 *  uses that — Part D's pricing table gives every tier, including
 *  pro, an explicit user cap: broadcast 1, smart 2, business 5, pro
 *  10 total users, i.e. 0/1/4/9 beyond the owner). */
export const STAFF_LIMIT: Record<Plan, number | null> = {
  broadcast: 0,
  smart: 1,
  business: 4,
  pro: 9,
}

/** Contacts create/import limit per Part D's pricing table. */
export const CONTACTS_LIMIT: Record<Plan, number> = {
  broadcast: 2000,
  smart: 5000,
  business: 10000,
  pro: 25000,
}

export const TRIAL_ENDING_SOON_DAYS = 3

export interface BusinessPlanContext {
  plan: Plan
  status: BusinessStatus
  trial_ends_at: string | null
  /** Per-business admin overrides (migration 049's plan_overrides
   *  jsonb column) — merged on top of the plan's own limits by
   *  getEntitlement(). Optional: older call sites that never load
   *  this column simply get no overrides applied. */
  plan_overrides?: { contacts_limit?: number; staff_limit?: number } | null
}

function isTrialActive(biz: BusinessPlanContext, now: Date): boolean {
  if (biz.status !== 'trial') return false
  if (!biz.trial_ends_at) return true
  return new Date(biz.trial_ends_at).getTime() >= now.getTime()
}

/** Effective plan rank for feature/seat/contact checks: during an
 *  active trial every business is treated as at least 'business'
 *  (the rename-preserving equivalent of M1-5's old starter/growth/pro
 *  trial bump to 'growth'), regardless of the plan it'll convert to.
 *  A plan already above that (pro) is never downgraded by this. */
function effectiveRank(biz: BusinessPlanContext, now: Date): number {
  const base = PLAN_RANK[biz.plan]
  return isTrialActive(biz, now) ? Math.max(base, PLAN_RANK.business) : base
}

function planAtRank(rank: number, fallback: Plan): Plan {
  const match = (Object.keys(PLAN_RANK) as Plan[]).find((p) => PLAN_RANK[p] === rank)
  return match ?? fallback
}

/** Used in the UI (hide/lock with an "Upgrade" badge) AND in API routes (403). */
export function can(biz: BusinessPlanContext, feature: Feature, now: Date = new Date()): boolean {
  return effectiveRank(biz, now) >= PLAN_RANK[FEATURE_MIN_PLAN[feature]]
}

/** Staff seats allowed beyond the owner, honoring the trial bump and
 *  any plan_overrides.staff_limit. null = unlimited. */
export function maxStaff(biz: BusinessPlanContext, now: Date = new Date()): number | null {
  if (biz.plan_overrides?.staff_limit !== undefined) return biz.plan_overrides.staff_limit
  return STAFF_LIMIT[planAtRank(effectiveRank(biz, now), biz.plan)]
}

export function canInviteStaff(
  biz: BusinessPlanContext,
  currentStaffCount: number,
  now: Date = new Date(),
): boolean {
  const limit = maxStaff(biz, now)
  return limit === null || currentStaffCount < limit
}

/** Contacts allowed, honoring the trial bump and any
 *  plan_overrides.contacts_limit. */
export function maxContacts(biz: BusinessPlanContext, now: Date = new Date()): number {
  if (biz.plan_overrides?.contacts_limit !== undefined) return biz.plan_overrides.contacts_limit
  return CONTACTS_LIMIT[planAtRank(effectiveRank(biz, now), biz.plan)]
}

export function canCreateContact(
  biz: BusinessPlanContext,
  currentContactCount: number,
  now: Date = new Date(),
): boolean {
  return currentContactCount < maxContacts(biz, now)
}

/** auto-reply (greeting/menu, keyword replies, away message) and flow
 *  runtime — smart+. STOP/START opt-out handling is `stop_handling`,
 *  not this, and is never gated by plan. */
export function canUseAutoReply(biz: BusinessPlanContext, now: Date = new Date()): boolean {
  return can(biz, 'auto_reply', now)
}

/** Offers/coupons (claim + redeem) — business+. */
export function canUseOffers(biz: BusinessPlanContext, now: Date = new Date()): boolean {
  return can(biz, 'claim_codes', now)
}

export function canUseCatalog(biz: BusinessPlanContext, now: Date = new Date()): boolean {
  return can(biz, 'catalog', now)
}

export function canUseLeads(biz: BusinessPlanContext, now: Date = new Date()): boolean {
  return can(biz, 'leads', now)
}

export interface Entitlement {
  plan: Plan
  contactsLimit: number
  staffLimit: number | null
  features: Record<Feature, boolean>
}

const ALL_FEATURES = Object.keys(FEATURE_MIN_PLAN) as Feature[]

/**
 * getEntitlement(business) = this plan's limits merged with
 * plan_overrides (Part D item 2) — the single object the owner-facing
 * Settings → Plan page and any new enforcement call site should read,
 * instead of calling maxStaff/maxContacts/can() piecemeal.
 */
export function getEntitlement(biz: BusinessPlanContext, now: Date = new Date()): Entitlement {
  return {
    plan: biz.plan,
    contactsLimit: maxContacts(biz, now),
    staffLimit: maxStaff(biz, now),
    features: Object.fromEntries(ALL_FEATURES.map((f) => [f, can(biz, f, now)])) as Record<Feature, boolean>,
  }
}

/** Drives the admin businesses list's "trial ending soon" badge —
 *  M1-5 item 2. No auto-message to the shop; this is purely what the
 *  admin list renders. */
export function isTrialEndingSoon(
  biz: Pick<BusinessPlanContext, 'status' | 'trial_ends_at'>,
  now: Date = new Date(),
): boolean {
  if (biz.status !== 'trial' || !biz.trial_ends_at) return false
  const diffDays = (new Date(biz.trial_ends_at).getTime() - now.getTime()) / (24 * 60 * 60 * 1000)
  return diffDays >= 0 && diffDays <= TRIAL_ENDING_SOON_DAYS
}
