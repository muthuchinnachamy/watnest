import { describe, it, expect } from 'vitest'
import {
  can,
  maxStaff,
  canInviteStaff,
  maxContacts,
  canCreateContact,
  canUseAutoReply,
  canUseOffers,
  canUseCatalog,
  canUseLeads,
  getEntitlement,
  isTrialEndingSoon,
  type BusinessPlanContext,
} from './features'

const NOW = new Date('2026-01-15T00:00:00Z')

function biz(overrides: Partial<BusinessPlanContext>): BusinessPlanContext {
  return { plan: 'broadcast', status: 'active', trial_ends_at: null, ...overrides }
}

describe('can', () => {
  it('broadcast plan gets only the always-on features', () => {
    expect(can(biz({ plan: 'broadcast' }), 'inbox', NOW)).toBe(true)
    expect(can(biz({ plan: 'broadcast' }), 'broadcasts', NOW)).toBe(true)
    expect(can(biz({ plan: 'broadcast' }), 'monthly_report', NOW)).toBe(true)
    expect(can(biz({ plan: 'broadcast' }), 'auto_reply', NOW)).toBe(false)
    expect(can(biz({ plan: 'broadcast' }), 'claim_codes', NOW)).toBe(false)
    expect(can(biz({ plan: 'broadcast' }), 'multiple_staff_logins', NOW)).toBe(false)
  })

  it('smart plan adds auto-reply and multi-staff, not offers/catalog/leads', () => {
    expect(can(biz({ plan: 'smart' }), 'auto_reply', NOW)).toBe(true)
    expect(can(biz({ plan: 'smart' }), 'multiple_staff_logins', NOW)).toBe(true)
    expect(can(biz({ plan: 'smart' }), 'weekly_whatsapp_report', NOW)).toBe(true)
    expect(can(biz({ plan: 'smart' }), 'claim_codes', NOW)).toBe(false)
    expect(can(biz({ plan: 'smart' }), 'catalog', NOW)).toBe(false)
    expect(can(biz({ plan: 'smart' }), 'leads', NOW)).toBe(false)
  })

  it('business plan adds offers/catalog/leads, not priority_support', () => {
    expect(can(biz({ plan: 'business' }), 'claim_codes', NOW)).toBe(true)
    expect(can(biz({ plan: 'business' }), 'redemption', NOW)).toBe(true)
    expect(can(biz({ plan: 'business' }), 'catalog', NOW)).toBe(true)
    expect(can(biz({ plan: 'business' }), 'leads', NOW)).toBe(true)
    expect(can(biz({ plan: 'business' }), 'priority_support', NOW)).toBe(false)
  })

  it('pro plan gets everything', () => {
    expect(can(biz({ plan: 'pro' }), 'priority_support', NOW)).toBe(true)
    expect(can(biz({ plan: 'pro' }), 'multiple_staff_logins', NOW)).toBe(true)
    expect(can(biz({ plan: 'pro' }), 'leads', NOW)).toBe(true)
  })

  it('an active trial unlocks every business-tier feature even on the broadcast plan', () => {
    const trialing = biz({ plan: 'broadcast', status: 'trial', trial_ends_at: '2026-01-20T00:00:00Z' })
    expect(can(trialing, 'claim_codes', NOW)).toBe(true)
    expect(can(trialing, 'catalog', NOW)).toBe(true)
    // Pro-only features stay locked even during a trial.
    expect(can(trialing, 'priority_support', NOW)).toBe(false)
  })

  it('an expired trial_ends_at does not grant the trial bump', () => {
    const expired = biz({ plan: 'broadcast', status: 'trial', trial_ends_at: '2026-01-01T00:00:00Z' })
    expect(can(expired, 'claim_codes', NOW)).toBe(false)
  })

  it('a trial with no trial_ends_at is treated as still active', () => {
    const openEnded = biz({ plan: 'broadcast', status: 'trial', trial_ends_at: null })
    expect(can(openEnded, 'claim_codes', NOW)).toBe(true)
  })

  it('trial never downgrades a pro plan', () => {
    const trialingPro = biz({ plan: 'pro', status: 'trial', trial_ends_at: '2026-01-20T00:00:00Z' })
    expect(can(trialingPro, 'priority_support', NOW)).toBe(true)
  })
})

describe('maxStaff / canInviteStaff', () => {
  it('broadcast allows owner only, no staff', () => {
    const b = biz({ plan: 'broadcast' })
    expect(maxStaff(b, NOW)).toBe(0)
    expect(canInviteStaff(b, 0, NOW)).toBe(false)
  })

  it('smart allows owner + 1 staff', () => {
    const b = biz({ plan: 'smart' })
    expect(maxStaff(b, NOW)).toBe(1)
    expect(canInviteStaff(b, 0, NOW)).toBe(true)
    expect(canInviteStaff(b, 1, NOW)).toBe(false)
  })

  it('business allows owner + 4 staff', () => {
    const b = biz({ plan: 'business' })
    expect(maxStaff(b, NOW)).toBe(4)
    expect(canInviteStaff(b, 3, NOW)).toBe(true)
    expect(canInviteStaff(b, 4, NOW)).toBe(false)
  })

  it('pro allows owner + 9 staff', () => {
    const b = biz({ plan: 'pro' })
    expect(maxStaff(b, NOW)).toBe(9)
    expect(canInviteStaff(b, 8, NOW)).toBe(true)
    expect(canInviteStaff(b, 9, NOW)).toBe(false)
  })

  it('an active trial bumps a broadcast business to the business-tier seat limit', () => {
    const trialing = biz({ plan: 'broadcast', status: 'trial', trial_ends_at: '2026-01-20T00:00:00Z' })
    expect(maxStaff(trialing, NOW)).toBe(4)
  })

  it('plan_overrides.staff_limit wins over the plan default', () => {
    const b = biz({ plan: 'broadcast', plan_overrides: { staff_limit: 12 } })
    expect(maxStaff(b, NOW)).toBe(12)
  })
})

describe('maxContacts / canCreateContact', () => {
  it('matches Part D pricing: broadcast 2000, smart 5000, business 10000, pro 25000', () => {
    expect(maxContacts(biz({ plan: 'broadcast' }), NOW)).toBe(2000)
    expect(maxContacts(biz({ plan: 'smart' }), NOW)).toBe(5000)
    expect(maxContacts(biz({ plan: 'business' }), NOW)).toBe(10000)
    expect(maxContacts(biz({ plan: 'pro' }), NOW)).toBe(25000)
  })

  it('canCreateContact respects the limit', () => {
    const b = biz({ plan: 'broadcast' })
    expect(canCreateContact(b, 1999, NOW)).toBe(true)
    expect(canCreateContact(b, 2000, NOW)).toBe(false)
  })

  it('plan_overrides.contacts_limit wins over the plan default', () => {
    const b = biz({ plan: 'broadcast', plan_overrides: { contacts_limit: 50 } })
    expect(maxContacts(b, NOW)).toBe(50)
  })

  it('an active trial bumps contacts to the business-tier limit', () => {
    const trialing = biz({ plan: 'broadcast', status: 'trial', trial_ends_at: '2026-01-20T00:00:00Z' })
    expect(maxContacts(trialing, NOW)).toBe(10000)
  })
})

describe('canUseAutoReply / canUseOffers / canUseCatalog / canUseLeads', () => {
  it('gate at the same tiers as the underlying feature flags', () => {
    expect(canUseAutoReply(biz({ plan: 'broadcast' }), NOW)).toBe(false)
    expect(canUseAutoReply(biz({ plan: 'smart' }), NOW)).toBe(true)
    expect(canUseOffers(biz({ plan: 'smart' }), NOW)).toBe(false)
    expect(canUseOffers(biz({ plan: 'business' }), NOW)).toBe(true)
    expect(canUseCatalog(biz({ plan: 'business' }), NOW)).toBe(true)
    expect(canUseLeads(biz({ plan: 'smart' }), NOW)).toBe(false)
  })
})

describe('getEntitlement', () => {
  it('merges plan limits with plan_overrides and lists every feature flag', () => {
    const b = biz({ plan: 'smart', plan_overrides: { contacts_limit: 6000 } })
    const entitlement = getEntitlement(b, NOW)
    expect(entitlement.plan).toBe('smart')
    expect(entitlement.contactsLimit).toBe(6000)
    expect(entitlement.staffLimit).toBe(1)
    expect(entitlement.features.auto_reply).toBe(true)
    expect(entitlement.features.catalog).toBe(false)
    expect(entitlement.features.priority_support).toBe(false)
  })
})

describe('isTrialEndingSoon', () => {
  it('true within 3 days of trial_ends_at', () => {
    expect(isTrialEndingSoon({ status: 'trial', trial_ends_at: '2026-01-17T00:00:00Z' }, NOW)).toBe(true)
    expect(isTrialEndingSoon({ status: 'trial', trial_ends_at: '2026-01-18T00:00:00Z' }, NOW)).toBe(true)
  })

  it('false beyond 3 days out', () => {
    expect(isTrialEndingSoon({ status: 'trial', trial_ends_at: '2026-01-25T00:00:00Z' }, NOW)).toBe(false)
  })

  it('false once trial_ends_at is in the past', () => {
    expect(isTrialEndingSoon({ status: 'trial', trial_ends_at: '2026-01-10T00:00:00Z' }, NOW)).toBe(false)
  })

  it('false for a non-trial business', () => {
    expect(isTrialEndingSoon({ status: 'active', trial_ends_at: '2026-01-16T00:00:00Z' }, NOW)).toBe(false)
  })

  it('false with no trial_ends_at set', () => {
    expect(isTrialEndingSoon({ status: 'trial', trial_ends_at: null }, NOW)).toBe(false)
  })
})
