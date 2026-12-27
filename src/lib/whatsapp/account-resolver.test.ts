import { describe, it, expect, vi, afterEach } from 'vitest'
import { getWhatsAppClient, getBusinessIdForUser, hasConnectedWhatsAppAccount } from './account-resolver'

function chainable(result: unknown) {
  const obj = {
    select: () => obj,
    eq: () => obj,
    order: () => obj,
    limit: () => obj,
    maybeSingle: async () => result,
  }
  return obj
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fakeDb(result: unknown): any {
  return { from: () => chainable(result) }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fakeDbSequence(results: unknown[]): any {
  let i = 0
  return { from: () => chainable(results[i++] ?? results[results.length - 1]) }
}

describe('getWhatsAppClient', () => {
  afterEach(() => {
    delete process.env.ALLOW_ENV_WHATSAPP_FALLBACK
    delete process.env.WHATSAPP_SYSTEM_TOKEN
    delete process.env.META_PHONE_NUMBER_ID
    delete process.env.META_WABA_ID
    delete process.env.META_ACCESS_TOKEN
  })

  it('resolves a platform_system_user account via businessId using WHATSAPP_SYSTEM_TOKEN', async () => {
    process.env.WHATSAPP_SYSTEM_TOKEN = 'system-token-1'
    const db = fakeDb({
      data: { phone_number_id: 'pnid-biz-A', waba_id: 'waba-A', token_source: 'platform_system_user', access_token_encrypted: null },
      error: null,
    })

    const client = await getWhatsAppClient(db, { businessId: 'biz-A' })

    expect(client).toEqual({ phoneNumberId: 'pnid-biz-A', wabaId: 'waba-A', token: 'system-token-1' })
  })

  it('resolves two different businesses to two different phoneNumberId/token pairs', async () => {
    process.env.WHATSAPP_SYSTEM_TOKEN = 'system-token-shared'
    const db = fakeDbSequence([
      {
        data: { phone_number_id: 'pnid-A', waba_id: 'waba-A', token_source: 'platform_system_user', access_token_encrypted: null },
        error: null,
      },
      {
        data: { phone_number_id: 'pnid-B', waba_id: 'waba-B', token_source: 'platform_system_user', access_token_encrypted: null },
        error: null,
      },
    ])

    const clientA = await getWhatsAppClient(db, { businessId: 'biz-A' })
    const clientB = await getWhatsAppClient(db, { businessId: 'biz-B' })

    expect(clientA.phoneNumberId).toBe('pnid-A')
    expect(clientB.phoneNumberId).toBe('pnid-B')
    expect(clientA.phoneNumberId).not.toBe(clientB.phoneNumberId)
  })

  it('resolves by phoneNumberId directly (webhook routing path)', async () => {
    process.env.WHATSAPP_SYSTEM_TOKEN = 'system-token-1'
    const db = fakeDb({
      data: { phone_number_id: 'pnid-1', waba_id: 'waba-1', token_source: 'platform_system_user', access_token_encrypted: null },
      error: null,
    })

    const client = await getWhatsAppClient(db, { phoneNumberId: 'pnid-1' })
    expect(client.phoneNumberId).toBe('pnid-1')
  })

  it('throws (no fallback) when nothing is found and ALLOW_ENV_WHATSAPP_FALLBACK is unset', async () => {
    const db = fakeDb({ data: null, error: null })
    await expect(getWhatsAppClient(db, { phoneNumberId: 'unknown' })).rejects.toThrow(/No WhatsApp account found/)
  })

  it('falls back to META_* env vars when ALLOW_ENV_WHATSAPP_FALLBACK=true and nothing is found', async () => {
    process.env.ALLOW_ENV_WHATSAPP_FALLBACK = 'true'
    process.env.META_PHONE_NUMBER_ID = 'env-pnid'
    process.env.META_WABA_ID = 'env-waba'
    process.env.META_ACCESS_TOKEN = 'env-token'
    const db = fakeDb({ data: null, error: null })

    const client = await getWhatsAppClient(db, { phoneNumberId: 'unknown' })
    expect(client).toEqual({
      phoneNumberId: 'env-pnid',
      wabaId: 'env-waba',
      token: 'env-token',
      onboardingType: null,
      linkStatus: 'linked',
    })
  })

  it('never logs or returns the token outside the returned object', async () => {
    process.env.WHATSAPP_SYSTEM_TOKEN = 'super-secret-token'
    const db = fakeDb({
      data: { phone_number_id: 'pnid-1', waba_id: 'waba-1', token_source: 'platform_system_user', access_token_encrypted: null },
      error: null,
    })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const client = await getWhatsAppClient(db, { businessId: 'biz-A' })

    for (const spy of [logSpy, warnSpy, errorSpy]) {
      for (const call of spy.mock.calls) {
        expect(JSON.stringify(call)).not.toContain('super-secret-token')
      }
    }
    expect(client.token).toBe('super-secret-token')
    logSpy.mockRestore()
    warnSpy.mockRestore()
    errorSpy.mockRestore()
  })
})

describe('getBusinessIdForUser', () => {
  it('returns the resolved business_id', async () => {
    const db = fakeDb({ data: { business_id: 'biz-A' }, error: null })
    await expect(getBusinessIdForUser(db, 'user-1')).resolves.toBe('biz-A')
  })

  it('throws when the user has no business', async () => {
    const db = fakeDb({ data: null, error: null })
    await expect(getBusinessIdForUser(db, 'user-1')).rejects.toThrow(/No business found/)
  })
})

describe('hasConnectedWhatsAppAccount', () => {
  it('returns true for an uppercase CONNECTED status (Meta\'s own casing)', async () => {
    const db = fakeDbSequence([
      { data: { business_id: 'biz-A' }, error: null },
      { data: { status: 'CONNECTED' }, error: null },
    ])
    await expect(hasConnectedWhatsAppAccount(db, 'user-1')).resolves.toBe(true)
  })

  it('returns true for a lowercase connected status (manual-connect casing)', async () => {
    const db = fakeDbSequence([
      { data: { business_id: 'biz-A' }, error: null },
      { data: { status: 'connected' }, error: null },
    ])
    await expect(hasConnectedWhatsAppAccount(db, 'user-1')).resolves.toBe(true)
  })

  it('returns false when the business has no default whatsapp_accounts row', async () => {
    const db = fakeDbSequence([
      { data: { business_id: 'biz-A' }, error: null },
      { data: null, error: null },
    ])
    await expect(hasConnectedWhatsAppAccount(db, 'user-1')).resolves.toBe(false)
  })

  it('returns false (not throw) when the user has no business at all', async () => {
    const db = fakeDb({ data: null, error: null })
    await expect(hasConnectedWhatsAppAccount(db, 'user-1')).resolves.toBe(false)
  })

  it('returns false for a disconnected default account', async () => {
    const db = fakeDbSequence([
      { data: { business_id: 'biz-A' }, error: null },
      { data: { status: 'disconnected' }, error: null },
    ])
    await expect(hasConnectedWhatsAppAccount(db, 'user-1')).resolves.toBe(false)
  })
})
