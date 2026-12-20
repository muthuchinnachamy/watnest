import { describe, it, expect } from 'vitest'
import { validateOffersInput, saveOffersSettings, OffersValidationError, QrTagTakenError, buildQrLink, formatOffer } from './offers'

const VALID: Parameters<typeof validateOffersInput>[0] = {
  welcomeOfferEnabled: true,
  welcomeOfferType: 'amount_off',
  welcomeOfferValue: 50,
  couponPrefix: 'WELC',
  couponValidityDays: 30,
  qrTag: 'counter1',
}

describe('validateOffersInput', () => {
  it('accepts a fully valid input', () => {
    expect(validateOffersInput(VALID)).toEqual({
      welcomeOfferEnabled: true,
      welcomeOfferType: 'amount_off',
      welcomeOfferValue: 50,
      couponPrefix: 'WELC',
      couponValidityDays: 30,
      qrTag: 'counter1',
    })
  })

  it('clears type/value when the welcome offer is disabled, even if set', () => {
    const result = validateOffersInput({ ...VALID, welcomeOfferEnabled: false })
    expect(result.welcomeOfferType).toBeNull()
    expect(result.welcomeOfferValue).toBeNull()
  })

  it('rejects an invalid offer type when enabled', () => {
    expect(() => validateOffersInput({ ...VALID, welcomeOfferType: 'bogus' })).toThrow(OffersValidationError)
  })

  it('rejects a non-positive offer value when enabled', () => {
    expect(() => validateOffersInput({ ...VALID, welcomeOfferValue: 0 })).toThrow(OffersValidationError)
    expect(() => validateOffersInput({ ...VALID, welcomeOfferValue: -5 })).toThrow(OffersValidationError)
  })

  it('rejects percent_off over 100', () => {
    expect(() =>
      validateOffersInput({ ...VALID, welcomeOfferType: 'percent_off', welcomeOfferValue: 150 }),
    ).toThrow(OffersValidationError)
  })

  it.each(['welc', 'WELCOMEOFF', 'WE-LC'])('rejects coupon prefix "%s"', (prefix) => {
    expect(() => validateOffersInput({ ...VALID, couponPrefix: prefix })).toThrow(OffersValidationError)
  })

  it('accepts a null coupon prefix', () => {
    expect(() => validateOffersInput({ ...VALID, welcomeOfferEnabled: false, couponPrefix: null })).not.toThrow()
  })

  it('rejects a non-positive validity', () => {
    expect(() => validateOffersInput({ ...VALID, couponValidityDays: 0 })).toThrow(OffersValidationError)
  })

  it.each(['ab', 'Counter1', 'counter_1', 'a'.repeat(21)])('rejects QR tag "%s"', (tag) => {
    expect(() => validateOffersInput({ ...VALID, qrTag: tag })).toThrow(OffersValidationError)
  })

  it.each(['abc', 'counter1', 'a'.repeat(20)])('accepts QR tag "%s"', (tag) => {
    expect(() => validateOffersInput({ ...VALID, qrTag: tag })).not.toThrow()
  })
})

describe('saveOffersSettings — QR tag uniqueness', () => {
  function fakeDb(error: { code?: string; message: string } | null) {
    return { from: () => ({ upsert: async () => ({ error }) }) } as never
  }

  it('translates a unique-violation on qr_tag into QrTagTakenError', async () => {
    const db = fakeDb({ code: '23505', message: 'duplicate key value violates unique constraint "idx_consent_settings_qr_tag"' })
    const settings = validateOffersInput(VALID)
    await expect(saveOffersSettings(db, 'user-1', 'business-1', settings)).rejects.toThrow(QrTagTakenError)
  })

  it('passes through an unrelated DB error unchanged', async () => {
    const db = fakeDb({ message: 'connection reset' })
    const settings = validateOffersInput(VALID)
    await expect(saveOffersSettings(db, 'user-1', 'business-1', settings)).rejects.toThrow('connection reset')
  })

  it('succeeds with no error', async () => {
    const db = fakeDb(null)
    const settings = validateOffersInput(VALID)
    await expect(saveOffersSettings(db, 'user-1', 'business-1', settings)).resolves.toBeUndefined()
  })
})

describe('buildQrLink', () => {
  it('builds a wa.me prefilled OFFERS link', () => {
    expect(buildQrLink('919876543210', 'counter1')).toBe(
      'https://wa.me/919876543210?text=OFFERS%20%23counter1',
    )
  })
})

describe('formatOffer', () => {
  it('renders amount_off as rupees', () => {
    expect(formatOffer('amount_off', 50)).toBe('₹50 off')
  })

  it('renders percent_off as a percentage, never with the ₹ sign', () => {
    expect(formatOffer('percent_off', 20)).toBe('20% off')
  })
})
