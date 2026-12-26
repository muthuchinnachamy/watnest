/**
 * M1-5: plan feature flags. Pure logic, no DB/network import, so it's
 * usable from both the UI (hide/lock with an "Upgrade" badge) and API
 * routes (403) without duplicating the plan→feature map.
 */

export type Plan = 'starter' | 'growth' | 'pro'
export const PLANS = ['starter', 'growth', 'pro'] as const satisfies readonly Plan[]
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

const PLAN_RANK: Record<Plan, number> = { starter: 0, growth: 1, pro: 2 }

/** Minimum plan that unlocks each feature — spec's "starter: X, Y / growth: + A, B / pro: + C, D". */
const FEATURE_MIN_PLAN: Record<Feature, Plan> = {
  inbox: 'starter',
  contacts: 'starter',
  broadcasts: 'starter',
  stop_handling: 'starter',
  monthly_report: 'starter',
  claim_codes: 'growth',
  redemption: 'growth',
  weekly_whatsapp_report: 'growth',
  multiple_staff_logins: 'pro',
  priority_support: 'pro',
}

/** Staff seats beyond the owner. null = unlimited. Starter/Growth/Pro
 *  limits per the business call (overrides the doc's original
 *  "starter/growth = owner + 1 staff" — growth now gets 2). */
export const STAFF_LIMIT: Record<Plan, number | null> = {
  starter: 1,
  growth: 2,
  pro: null,
}

export const TRIAL_ENDING_SOON_DAYS = 3

export interface BusinessPlanContext {
  plan: Plan
  status: BusinessStatus
  trial_ends_at: string | null
}

function isTrialActive(biz: BusinessPlanContext, now: Date): boolean {
  if (biz.status !== 'trial') return false
  if (!biz.trial_ends_at) return true
  return new Date(biz.trial_ends_at).getTime() >= now.getTime()
}

/** Effective plan rank for feature/seat checks: during an active
 *  trial every business is treated as at least 'growth', regardless
 *  of the plan it'll convert to. A plan already above growth (pro)
 *  is never downgraded by this. */
function effectiveRank(biz: BusinessPlanContext, now: Date): number {
  const base = PLAN_RANK[biz.plan]
  return isTrialActive(biz, now) ? Math.max(base, PLAN_RANK.growth) : base
}

function planAtRank(rank: number, fallback: Plan): Plan {
  const match = (Object.keys(PLAN_RANK) as Plan[]).find((p) => PLAN_RANK[p] === rank)
  return match ?? fallback
}

/** Used in the UI (hide/lock with an "Upgrade" badge) AND in API routes (403). */
export function can(biz: BusinessPlanContext, feature: Feature, now: Date = new Date()): boolean {
  return effectiveRank(biz, now) >= PLAN_RANK[FEATURE_MIN_PLAN[feature]]
}

/** Staff seats allowed beyond the owner, honoring the trial bump. null = unlimited. */
export function maxStaff(biz: BusinessPlanContext, now: Date = new Date()): number | null {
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
