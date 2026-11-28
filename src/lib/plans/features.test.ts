import { describe, it, expect } from 'vitest'
import { can, maxStaff, canInviteStaff, isTrialEndingSoon, type BusinessPlanContext } from './features'

const NOW = new Date('2026-01-15T00:00:00Z')

function biz(overrides: Partial<BusinessPlanContext>): BusinessPlanContext {
  return { plan: 'starter', status: 'active', trial_ends_at: null, ...overrides }
}

describe('can', () => {
  it('starter plan gets starter features only', () => {
    expect(can(biz({ plan: 'starter' }), 'inbox', NOW)).toBe(true)
    expect(can(biz({ plan: 'starter' }), 'claim_codes', NOW)).toBe(false)
    expect(can(biz({ plan: 'starter' }), 'multiple_staff_logins', NOW)).toBe(false)
  })

  it('growth plan gets starter + growth features, not pro', () => {
    expect(can(biz({ plan: 'growth' }), 'claim_codes', NOW)).toBe(true)
    expect(can(biz({ plan: 'growth' }), 'redemption', NOW)).toBe(true)
    expect(can(biz({ plan: 'growth' }), 'priority_support', NOW)).toBe(false)
  })

  it('pro plan gets everything', () => {
    expect(can(biz({ plan: 'pro' }), 'priority_support', NOW)).toBe(true)
    expect(can(biz({ plan: 'pro' }), 'multiple_staff_logins', NOW)).toBe(true)
  })

  it('an active trial unlocks every growth feature even on the starter plan', () => {
    const trialing = biz({ plan: 'starter', status: 'trial', trial_ends_at: '2026-01-20T00:00:00Z' })
    expect(can(trialing, 'claim_codes', NOW)).toBe(true)
    expect(can(trialing, 'redemption', NOW)).toBe(true)
    // Pro-only features stay locked even during a trial.
    expect(can(trialing, 'priority_support', NOW)).toBe(false)
  })

  it('an expired trial_ends_at does not grant the trial bump', () => {
    const expired = biz({ plan: 'starter', status: 'trial', trial_ends_at: '2026-01-01T00:00:00Z' })
    expect(can(expired, 'claim_codes', NOW)).toBe(false)
  })

  it('a trial with no trial_ends_at is treated as still active', () => {
    const openEnded = biz({ plan: 'starter', status: 'trial', trial_ends_at: null })
    expect(can(openEnded, 'claim_codes', NOW)).toBe(true)
  })

  it('trial never downgrades a pro plan', () => {
    const trialingPro = biz({ plan: 'pro', status: 'trial', trial_ends_at: '2026-01-20T00:00:00Z' })
    expect(can(trialingPro, 'priority_support', NOW)).toBe(true)
  })
})

describe('maxStaff / canInviteStaff', () => {
  it('starter allows owner + 1 staff', () => {
    const b = biz({ plan: 'starter' })
    expect(maxStaff(b, NOW)).toBe(1)
    expect(canInviteStaff(b, 0, NOW)).toBe(true)
    expect(canInviteStaff(b, 1, NOW)).toBe(false)
  })

  it('growth allows owner + 2 staff', () => {
    const b = biz({ plan: 'growth' })
    expect(maxStaff(b, NOW)).toBe(2)
    expect(canInviteStaff(b, 1, NOW)).toBe(true)
    expect(canInviteStaff(b, 2, NOW)).toBe(false)
  })

  it('pro allows unlimited staff', () => {
    const b = biz({ plan: 'pro' })
    expect(maxStaff(b, NOW)).toBeNull()
    expect(canInviteStaff(b, 50, NOW)).toBe(true)
  })

  it('an active trial bumps a starter business to the growth seat limit', () => {
    const trialing = biz({ plan: 'starter', status: 'trial', trial_ends_at: '2026-01-20T00:00:00Z' })
    expect(maxStaff(trialing, NOW)).toBe(2)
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
