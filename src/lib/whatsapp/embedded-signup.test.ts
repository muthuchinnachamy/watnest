import { describe, it, expect, vi, beforeEach } from 'vitest'
import { completeEmbeddedSignup } from './embedded-signup'

const exchangeEmbeddedSignupCode = vi.fn()
const getWabaPhoneNumbers = vi.fn()
const getPhoneNumberStatus = vi.fn()
const subscribeApp = vi.fn()
const registerPhoneNumber = vi.fn()
const requestSmbAppDataSync = vi.fn()
const getMe = vi.fn()
const assignSystemUserToWaba = vi.fn()

vi.mock('./meta-api', async () => {
  const actual = await vi.importActual<typeof import('./meta-api')>('./meta-api')
  return {
    ...actual,
    exchangeEmbeddedSignupCode: (...args: unknown[]) => exchangeEmbeddedSignupCode(...args),
    getWabaPhoneNumbers: (...args: unknown[]) => getWabaPhoneNumbers(...args),
    getPhoneNumberStatus: (...args: unknown[]) => getPhoneNumberStatus(...args),
    subscribeApp: (...args: unknown[]) => subscribeApp(...args),
    registerPhoneNumber: (...args: unknown[]) => registerPhoneNumber(...args),
    requestSmbAppDataSync: (...args: unknown[]) => requestSmbAppDataSync(...args),
    getMe: (...args: unknown[]) => getMe(...args),
    assignSystemUserToWaba: (...args: unknown[]) => assignSystemUserToWaba(...args),
  }
})

function fakeDb(opts: {
  existingLink?: { business_id: string } | null
  currentDefault?: { phone_number_id: string } | null
  upsertError?: { message: string } | null
}) {
  const upsert = vi.fn().mockResolvedValue({ error: opts.upsertError ?? null })
  const update = vi.fn().mockReturnValue({
    eq: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }),
  })
  let selectCall = 0
  const from = vi.fn((table: string) => {
    if (table === 'businesses') {
      return { update }
    }
    return {
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: opts.currentDefault ?? null, error: null }),
          }),
          maybeSingle: async () => {
            selectCall++
            return { data: opts.existingLink ?? null, error: null }
          },
        }),
      }),
      upsert,
    }
  })
  return { from, upsert, update, selectCall: () => selectCall }
}

const ARGS = {
  businessId: 'biz-A',
  code: 'auth-code-1',
  wabaId: 'waba-1',
  phoneNumberId: 'pnid-1',
  connectionType: 'api_only' as const,
}

describe('completeEmbeddedSignup', () => {
  beforeEach(() => {
    exchangeEmbeddedSignupCode.mockReset()
    getWabaPhoneNumbers.mockReset()
    getPhoneNumberStatus.mockReset()
    subscribeApp.mockReset()
    registerPhoneNumber.mockReset()
    requestSmbAppDataSync.mockReset()
    getMe.mockReset()
    assignSystemUserToWaba.mockReset()
    delete process.env.WHATSAPP_SYSTEM_TOKEN
  })

  it('api_only happy path: exchange, ownership, subscribe, register, save — sync skipped', async () => {
    exchangeEmbeddedSignupCode.mockResolvedValue('biz-token-1')
    getWabaPhoneNumbers.mockResolvedValue([{ id: 'pnid-1' }])
    getPhoneNumberStatus.mockResolvedValue({
      display_phone_number: '+911234567890',
      verified_name: 'Sri X Textiles',
      status: 'PENDING',
    })
    subscribeApp.mockResolvedValue(undefined)
    registerPhoneNumber.mockResolvedValue(undefined)
    const db = fakeDb({ existingLink: null, currentDefault: null })

    const result = await completeEmbeddedSignup(db as never, ARGS)

    expect(result.success).toBe(true)
    expect(result.steps.map((s) => s.step)).toEqual(['exchange', 'ownership', 'subscribe', 'register', 'sync', 'save'])
    expect(registerPhoneNumber).toHaveBeenCalledWith(expect.objectContaining({ phoneNumberId: 'pnid-1', accessToken: 'biz-token-1' }))
    expect(requestSmbAppDataSync).not.toHaveBeenCalled()
    expect(db.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        business_id: 'biz-A',
        phone_number_id: 'pnid-1',
        token_source: 'business',
        onboarding_type: 'embedded',
        link_status: 'linked',
      }),
      { onConflict: 'phone_number_id' },
    )
  })

  it('coexistence happy path: registration skipped, sync requested twice', async () => {
    exchangeEmbeddedSignupCode.mockResolvedValue('biz-token-2')
    getWabaPhoneNumbers.mockResolvedValue([{ id: 'pnid-1' }])
    getPhoneNumberStatus.mockResolvedValue({ display_phone_number: '+911234567890', status: 'CONNECTED' })
    subscribeApp.mockResolvedValue(undefined)
    requestSmbAppDataSync.mockResolvedValue(undefined)
    const db = fakeDb({ existingLink: null, currentDefault: null })

    const result = await completeEmbeddedSignup(db as never, { ...ARGS, connectionType: 'coexistence' })

    expect(result.success).toBe(true)
    expect(registerPhoneNumber).not.toHaveBeenCalled()
    expect(requestSmbAppDataSync).toHaveBeenCalledWith(
      expect.objectContaining({ phoneNumberId: 'pnid-1', syncType: 'smb_app_state_sync' }),
    )
    expect(requestSmbAppDataSync).toHaveBeenCalledWith(
      expect.objectContaining({ phoneNumberId: 'pnid-1', syncType: 'history' }),
    )
    expect(db.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ onboarding_type: 'coexistence', contacts_sync_status: 'requested', history_sync_status: 'requested' }),
      { onConflict: 'phone_number_id' },
    )
    // First-ever account for this business + coexistence -> courtesy
    // mode='broadcast_only' default, never overriding an explicit choice.
    expect(db.update).toHaveBeenCalledWith({ mode: 'broadcast_only' })
  })

  it('fails at the ownership step when the phone number is not on the reported WABA', async () => {
    exchangeEmbeddedSignupCode.mockResolvedValue('biz-token-3')
    getWabaPhoneNumbers.mockResolvedValue([{ id: 'some-other-pnid' }])
    getPhoneNumberStatus.mockResolvedValue({ display_phone_number: '+911234567890', status: 'PENDING' })
    const db = fakeDb({ existingLink: null, currentDefault: null })

    const result = await completeEmbeddedSignup(db as never, ARGS)

    expect(result.success).toBe(false)
    expect(result.steps.at(-1)).toMatchObject({ step: 'ownership', ok: false })
    expect(subscribeApp).not.toHaveBeenCalled()
  })

  it('rejects a phone number already connected to a different business', async () => {
    exchangeEmbeddedSignupCode.mockResolvedValue('biz-token-4')
    getWabaPhoneNumbers.mockResolvedValue([{ id: 'pnid-1' }])
    getPhoneNumberStatus.mockResolvedValue({ display_phone_number: '+911234567890', status: 'PENDING' })
    const db = fakeDb({ existingLink: { business_id: 'biz-OTHER' }, currentDefault: null })

    const result = await completeEmbeddedSignup(db as never, ARGS)

    expect(result.success).toBe(false)
    expect(result.steps.at(-1)).toMatchObject({ step: 'ownership', ok: false })
    expect(result.steps.at(-1)?.message).toMatch(/different business/)
  })

  it('stops at exchange when the code exchange fails, never calling later steps', async () => {
    exchangeEmbeddedSignupCode.mockRejectedValue(new Error('invalid or expired code'))
    const db = fakeDb({ existingLink: null, currentDefault: null })

    const result = await completeEmbeddedSignup(db as never, ARGS)

    expect(result.success).toBe(false)
    expect(result.steps).toEqual([{ step: 'exchange', ok: false, message: 'invalid or expired code' }])
    expect(getWabaPhoneNumbers).not.toHaveBeenCalled()
  })

  it('does not auto-set mode=broadcast_only for coexistence when an account already existed for the business', async () => {
    exchangeEmbeddedSignupCode.mockResolvedValue('biz-token-5')
    getWabaPhoneNumbers.mockResolvedValue([{ id: 'pnid-1' }])
    getPhoneNumberStatus.mockResolvedValue({ display_phone_number: '+911234567890', status: 'CONNECTED' })
    subscribeApp.mockResolvedValue(undefined)
    requestSmbAppDataSync.mockResolvedValue(undefined)
    // existingLink belongs to THIS business (biz-A) — a reconnect, not a first-ever connect.
    const db = fakeDb({ existingLink: { business_id: 'biz-A' }, currentDefault: { phone_number_id: 'pnid-1' } })

    const result = await completeEmbeddedSignup(db as never, { ...ARGS, connectionType: 'coexistence' })

    expect(result.success).toBe(true)
    expect(db.update).not.toHaveBeenCalled()
  })
})
