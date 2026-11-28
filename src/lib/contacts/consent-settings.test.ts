import { describe, it, expect } from 'vitest'
import { resolveConsentSettings, DEFAULT_COUPON_AMOUNT, DEFAULT_COUPON_PREFIX } from './consent-settings'

function fakeDb(row: Record<string, unknown> | null) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: row, error: null }),
        }),
      }),
    }),
  } as never
}

describe('resolveConsentSettings — M1-4 single source of truth', () => {
  it('no row at all: preserves pre-M1-4 always-on behavior', async () => {
    const result = await resolveConsentSettings(fakeDb(null), 'user-1')
    expect(result.welcomeOfferEnabled).toBe(true)
    expect(result.couponAmount).toBe(DEFAULT_COUPON_AMOUNT)
    expect(result.couponPrefix).toBe(DEFAULT_COUPON_PREFIX)
  })

  it('reads welcome_offer_value / coupon_prefix, not the legacy coupon_amount column', async () => {
    const result = await resolveConsentSettings(
      fakeDb({
        welcome_offer_enabled: true,
        welcome_offer_value: 100,
        coupon_prefix: 'TESTSHOP',
        // Legacy field, still present in the DB but must be ignored.
        coupon_amount: 999,
      }),
      'user-1',
    )
    expect(result.couponAmount).toBe(100)
    expect(result.couponPrefix).toBe('TESTSHOP')
  })

  it('an existing row with welcome_offer_enabled=false is honored (no fallback to always-on)', async () => {
    const result = await resolveConsentSettings(
      fakeDb({ welcome_offer_enabled: false, welcome_offer_value: 100, coupon_prefix: 'TESTSHOP' }),
      'user-1',
    )
    expect(result.welcomeOfferEnabled).toBe(false)
  })

  it('an existing row with no coupon_prefix set falls back to the default prefix', async () => {
    const result = await resolveConsentSettings(
      fakeDb({ welcome_offer_enabled: true, welcome_offer_value: 100, coupon_prefix: null }),
      'user-1',
    )
    expect(result.couponPrefix).toBe(DEFAULT_COUPON_PREFIX)
  })

  it('no row at all: defaults couponType to amount_off and couponValidityDays to null (no expiry)', async () => {
    const result = await resolveConsentSettings(fakeDb(null), 'user-1')
    expect(result.couponType).toBe('amount_off')
    expect(result.couponValidityDays).toBeNull()
  })

  it('reads welcome_offer_type and coupon_validity_days off the row', async () => {
    const result = await resolveConsentSettings(
      fakeDb({ welcome_offer_type: 'percent_off', coupon_validity_days: 30 }),
      'user-1',
    )
    expect(result.couponType).toBe('percent_off')
    expect(result.couponValidityDays).toBe(30)
  })
})
