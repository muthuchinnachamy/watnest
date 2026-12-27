import { describe, it, expect, vi, beforeEach } from 'vitest'
import { connectWhatsAppNumber, PARTNER_SHARE_HINT } from './connect-number'
import { MetaApiError } from './meta-api'

const getPhoneNumberStatus = vi.fn()
const registerPhoneNumber = vi.fn()
const subscribeApp = vi.fn()

vi.mock('./meta-api', async () => {
  const actual = await vi.importActual<typeof import('./meta-api')>('./meta-api')
  return {
    ...actual,
    getPhoneNumberStatus: (...args: unknown[]) => getPhoneNumberStatus(...args),
    registerPhoneNumber: (...args: unknown[]) => registerPhoneNumber(...args),
    subscribeApp: (...args: unknown[]) => subscribeApp(...args),
  }
})

function fakeDb(opts: {
  existingLink?: { business_id: string } | null
  currentDefault?: { phone_number_id: string } | null
  upsertError?: { message: string } | null
}) {
  const upsert = vi.fn().mockResolvedValue({ error: opts.upsertError ?? null })
  let call = 0
  const from = vi.fn(() => ({
    select: () => ({
      eq: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: opts.currentDefault ?? null, error: null }),
        }),
        maybeSingle: async () => {
          call++
          return { data: opts.existingLink ?? null, error: null }
        },
      }),
    }),
    upsert,
  }))
  return { from, upsert, callCount: () => call }
}

const ARGS = { businessId: 'biz-A', wabaId: 'waba-1', phoneNumberId: 'pnid-1', accessToken: 'sys-token' }

describe('connectWhatsAppNumber', () => {
  beforeEach(() => {
    getPhoneNumberStatus.mockReset()
    registerPhoneNumber.mockReset()
    subscribeApp.mockReset()
  })

  it('happy path: validates, registers (not yet connected), subscribes, saves', async () => {
    getPhoneNumberStatus.mockResolvedValue({
      display_phone_number: '+911234567890',
      verified_name: 'Sri X Textiles',
      status: 'PENDING',
      name_status: 'APPROVED',
      quality_rating: 'GREEN',
    })
    registerPhoneNumber.mockResolvedValue(undefined)
    subscribeApp.mockResolvedValue(undefined)
    const db = fakeDb({ existingLink: null, currentDefault: null })

    const result = await connectWhatsAppNumber(db as never, ARGS)

    expect(result.success).toBe(true)
    expect(result.steps.map((s) => s.step)).toEqual(['validate', 'register', 'subscribe', 'save'])
    expect(registerPhoneNumber).toHaveBeenCalledWith(
      expect.objectContaining({ phoneNumberId: 'pnid-1', accessToken: 'sys-token' }),
    )
    expect(subscribeApp).toHaveBeenCalledWith({ wabaId: 'waba-1', accessToken: 'sys-token' })
    expect(db.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ business_id: 'biz-A', phone_number_id: 'pnid-1', is_default: true }),
      { onConflict: 'phone_number_id' },
    )
  })

  it('registers with the admin-supplied PIN instead of a random one (STATUS.md open item 2)', async () => {
    getPhoneNumberStatus.mockResolvedValue({ status: 'PENDING', display_phone_number: '+911234567890' })
    registerPhoneNumber.mockResolvedValue(undefined)
    subscribeApp.mockResolvedValue(undefined)
    const db = fakeDb({ existingLink: null, currentDefault: null })

    await connectWhatsAppNumber(db as never, { ...ARGS, pin: '246810' })

    expect(registerPhoneNumber).toHaveBeenCalledWith(
      expect.objectContaining({ phoneNumberId: 'pnid-1', accessToken: 'sys-token', pin: '246810' }),
    )
  })

  it('surfaces the partner-share hint on a permission error (code 100/200/10)', async () => {
    getPhoneNumberStatus.mockRejectedValue(new MetaApiError('No permission', 403, 100))
    const db = fakeDb({})

    const result = await connectWhatsAppNumber(db as never, ARGS)

    expect(result.success).toBe(false)
    expect(result.steps).toEqual([{ step: 'validate', ok: false, message: PARTNER_SHARE_HINT }])
    expect(registerPhoneNumber).not.toHaveBeenCalled()
  })

  it('rejects a phone_number_id already linked to a different business', async () => {
    getPhoneNumberStatus.mockResolvedValue({ status: 'CONNECTED', display_phone_number: '+911234567890' })
    const db = fakeDb({ existingLink: { business_id: 'biz-OTHER' } })

    const result = await connectWhatsAppNumber(db as never, ARGS)

    expect(result.success).toBe(false)
    expect(result.steps.at(-1)).toEqual({
      step: 'ownership',
      ok: false,
      message: 'This phone number is already connected to a different business.',
    })
    expect(registerPhoneNumber).not.toHaveBeenCalled()
    expect(db.upsert).not.toHaveBeenCalled()
  })

  it('skips register when already CONNECTED, and is idempotent on re-run', async () => {
    getPhoneNumberStatus.mockResolvedValue({ status: 'CONNECTED', display_phone_number: '+911234567890' })
    subscribeApp.mockResolvedValue(undefined)
    const db = fakeDb({ existingLink: { business_id: 'biz-A' }, currentDefault: { phone_number_id: 'pnid-1' } })

    const first = await connectWhatsAppNumber(db as never, ARGS)
    const second = await connectWhatsAppNumber(db as never, ARGS)

    expect(first.success).toBe(true)
    expect(second.success).toBe(true)
    for (const result of [first, second]) {
      expect(result.steps.find((s) => s.step === 'register')).toEqual({
        step: 'register',
        ok: true,
        message: 'Already connected — register skipped.',
      })
    }
    expect(registerPhoneNumber).not.toHaveBeenCalled()
    expect(db.upsert).toHaveBeenCalledTimes(2)
  })

  it('does not overwrite the business default when connecting a second number', async () => {
    getPhoneNumberStatus.mockResolvedValue({ status: 'CONNECTED', display_phone_number: '+919999999999' })
    subscribeApp.mockResolvedValue(undefined)
    const db = fakeDb({ existingLink: null, currentDefault: { phone_number_id: 'pnid-OTHER' } })

    const result = await connectWhatsAppNumber(db as never, ARGS)

    expect(result.success).toBe(true)
    expect(db.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ is_default: false }),
      { onConflict: 'phone_number_id' },
    )
  })
})
