import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const engineSendTextMock = vi.fn().mockResolvedValue({ whatsapp_message_id: 'm1' })
vi.mock('@/lib/automations/meta-send', () => ({ engineSendText: engineSendTextMock }))

const recordOptInMock = vi.fn().mockResolvedValue({})
vi.mock('./consent', () => ({ recordOptIn: recordOptInMock }))

const { handleQrOptInMessage } = await import('./qr-optin-webhook')
const { DEFAULT_QR_REPLIES } = await import('./consent-settings')

function makeFakeDb(
  opts: {
    existingCoupon?: { code: string; amount: number; type?: string; expires_at?: string | null } | null
    tagRow?: { id: string } | null
  } = {},
) {
  const calls: Record<string, unknown[]> = {}
  const record = (table: string, payload: unknown) => {
    calls[table] = calls[table] ?? []
    calls[table].push(payload)
  }
  // History, not a single row — migration 030 dropped contact_coupons'
  // UNIQUE(contact_id), so an expired rescan INSERTs a new row onto
  // this array instead of overwriting opts.existingCoupon in place.
  // "Latest" is always the last entry.
  const couponRows: Record<string, unknown>[] = opts.existingCoupon ? [opts.existingCoupon] : []

  const from = (table: string) => {
    if (table === 'tags') {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: opts.tagRow ?? null, error: null }) }),
          }),
        }),
        insert: (payload: unknown) => ({
          select: () => ({
            single: async () => {
              record('tags.insert', payload)
              return { data: { id: 'tag-1' }, error: null }
            },
          }),
        }),
      }
    }
    if (table === 'contact_tags') {
      return {
        upsert: async (payload: unknown) => {
          record('contact_tags.upsert', payload)
          return { data: null, error: null }
        },
      }
    }
    if (table === 'contact_coupons') {
      return {
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: () => ({
                maybeSingle: async () => ({ data: couponRows[couponRows.length - 1] ?? null, error: null }),
              }),
            }),
          }),
        }),
        insert: (payload: unknown) => ({
          select: () => ({
            single: async () => {
              record('contact_coupons.insert', payload)
              couponRows.push(payload as Record<string, unknown>)
              return { data: payload, error: null }
            },
          }),
        }),
      }
    }
    throw new Error(`fake db: unexpected table "${table}"`)
  }

  return { from, calls } as unknown as SupabaseClient & { calls: Record<string, unknown[]> }
}

const baseArgs = {
  userId: 'user-1',
  businessId: 'business-1',
  contactId: 'contact-1',
  conversationId: 'conv-1',
  source: 'counter',
  messageText: 'OFFERS #counter',
  businessName: 'Priya Dress Shop',
  qrReplies: DEFAULT_QR_REPLIES,
  couponAmount: 75,
}

describe('handleQrOptInMessage — shop-tag coupon', () => {
  it('a new opt-in creates a coupon and interpolates the business name and amount from settings (not hardcoded)', async () => {
    const db = makeFakeDb()

    await handleQrOptInMessage({ db, currentOptInStatus: 'pending', ...baseArgs })

    expect(recordOptInMock).toHaveBeenCalledWith(db, expect.objectContaining({ source: 'qr', channel: 'counter' }))
    expect(db.calls['contact_coupons.insert']).toEqual([
      {
        user_id: 'user-1',
        business_id: 'business-1',
        contact_id: 'contact-1',
        source: 'counter',
        code: expect.any(String),
        amount: 75,
        type: 'amount_off',
        expires_at: null,
      },
    ])
    expect(engineSendTextMock).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringMatching(/Priya Dress Shop.*₹75 off code: WELCOME-\d{4}/),
      }),
    )
    expect(engineSendTextMock.mock.calls[0][0].text).not.toContain('₹50')
  })

  it('a rescan by an already-subscribed contact shows the existing code — no new coupon is created', async () => {
    const db = makeFakeDb({ existingCoupon: { code: '7777', amount: 75 } })

    await handleQrOptInMessage({ db, currentOptInStatus: 'yes', ...baseArgs })

    expect(db.calls['contact_coupons.insert']).toBeUndefined()
    expect(engineSendTextMock).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining('WELCOME-7777') }),
    )
    expect(engineSendTextMock).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining('already subscribed') }),
    )
  })

  it('never issues two different coupons for the same contact across repeated scans', async () => {
    const db = makeFakeDb()

    await handleQrOptInMessage({ db, currentOptInStatus: 'pending', ...baseArgs })
    const firstCode = engineSendTextMock.mock.calls[0][0].text.match(/WELCOME-(\d{4})/)[1]

    engineSendTextMock.mockClear()
    // Second scan — contact is now opted in, same db (coupon row persists in the fake).
    await handleQrOptInMessage({ db, currentOptInStatus: 'yes', ...baseArgs })
    const secondCode = engineSendTextMock.mock.calls[0][0].text.match(/WELCOME-(\d{4})/)[1]

    expect(secondCode).toBe(firstCode)
    expect(db.calls['contact_coupons.insert']).toHaveLength(1)
  })

  it('an already-subscribed opt-in path never records a new consent event or tag', async () => {
    const db = makeFakeDb({ existingCoupon: { code: '7777', amount: 75 } })
    recordOptInMock.mockClear()

    await handleQrOptInMessage({ db, currentOptInStatus: 'yes', ...baseArgs })

    expect(recordOptInMock).not.toHaveBeenCalled()
    expect(db.calls['contact_tags.upsert']).toBeUndefined()
  })

  it('M1-4: uses the business\'s configured coupon prefix instead of the hardcoded "WELCOME"', async () => {
    const db = makeFakeDb()

    await handleQrOptInMessage({
      db,
      currentOptInStatus: 'pending',
      ...baseArgs,
      couponAmount: 100,
      couponPrefix: 'TESTSHOP',
    })

    expect(engineSendTextMock).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringMatching(/₹100 off code: TESTSHOP-\d{4}/),
      }),
    )
    expect(db.calls['contact_coupons.insert']).toEqual([
      expect.objectContaining({ amount: 100 }),
    ])
  })

  it('M1-4: welcomeOfferEnabled=false opts the contact in and tags them, but sends no coupon', async () => {
    const db = makeFakeDb()

    await handleQrOptInMessage({
      db,
      currentOptInStatus: 'pending',
      ...baseArgs,
      welcomeOfferEnabled: false,
    })

    expect(recordOptInMock).toHaveBeenCalledWith(db, expect.objectContaining({ source: 'qr', channel: 'counter' }))
    expect(db.calls['contact_coupons.insert']).toBeUndefined()
    expect(engineSendTextMock).toHaveBeenCalledTimes(1)
    const text = engineSendTextMock.mock.calls[0][0].text as string
    expect(text).not.toMatch(/off code|WELCOME|\{amount\}|\{code\}/)
    expect(text).toContain('Priya Dress Shop')
  })

  it('M1-4: welcomeOfferEnabled=false on a rescan still sends no coupon', async () => {
    const db = makeFakeDb({ existingCoupon: { code: '7777', amount: 75 } })

    await handleQrOptInMessage({
      db,
      currentOptInStatus: 'yes',
      ...baseArgs,
      welcomeOfferEnabled: false,
    })

    expect(db.calls['contact_coupons.insert']).toBeUndefined()
    const text = engineSendTextMock.mock.calls[0][0].text as string
    expect(text).not.toContain('7777')
  })
})

describe('handleQrOptInMessage — gap-close: offer formatting, validity, consentSource', () => {
  it('renders a percent_off welcome offer as "X% off", never "₹X off"', async () => {
    const db = makeFakeDb()

    await handleQrOptInMessage({
      db,
      currentOptInStatus: 'pending',
      ...baseArgs,
      couponAmount: 20,
      couponType: 'percent_off',
    })

    const text = engineSendTextMock.mock.calls[0][0].text as string
    expect(text).toMatch(/20% off code: WELCOME-\d{4}/)
    expect(text).not.toContain('₹')
  })

  it('appends "Valid till <date>" when a validity period is configured', async () => {
    const db = makeFakeDb()
    const now = new Date('2026-01-01T00:00:00Z')

    await handleQrOptInMessage({
      db,
      currentOptInStatus: 'pending',
      ...baseArgs,
      couponValidityDays: 30,
      now,
    })

    const text = engineSendTextMock.mock.calls[0][0].text as string
    expect(text).toMatch(/Valid till \d{1,2} \w{3}\./)
    expect(db.calls['contact_coupons.insert']).toEqual([
      expect.objectContaining({ expires_at: new Date('2026-01-31T00:00:00Z').toISOString() }),
    ])
  })

  it('adds no "Valid till" suffix when couponValidityDays is null (no expiry)', async () => {
    const db = makeFakeDb()

    await handleQrOptInMessage({ db, currentOptInStatus: 'pending', ...baseArgs })

    const text = engineSendTextMock.mock.calls[0][0].text as string
    expect(text).not.toContain('Valid till')
  })

  it('a rescan of an EXPIRED coupon INSERTs a new row with a new code, leaving the expired row untouched (history)', async () => {
    const db = makeFakeDb({
      existingCoupon: { code: '7777', amount: 75, type: 'amount_off', expires_at: '2020-01-01T00:00:00Z' },
    })

    await handleQrOptInMessage({
      db,
      currentOptInStatus: 'yes',
      ...baseArgs,
      couponValidityDays: 30,
      now: new Date('2026-01-01T00:00:00Z'),
    })

    expect(db.calls['contact_coupons.insert']).toHaveLength(1)
    expect(db.calls['contact_coupons.insert']![0]).toEqual(
      expect.objectContaining({ contact_id: 'contact-1', code: expect.any(String), amount: 75 }),
    )
    const newCode = (db.calls['contact_coupons.insert']![0] as { code: string }).code
    expect(newCode).not.toBe('7777')
    const text = engineSendTextMock.mock.calls[0][0].text as string
    expect(text).not.toContain('7777')
    expect(text).toMatch(/WELCOME-\d{4}/)
  })

  it('a rescan of a still-active coupon (not expired) returns the same code — no insert', async () => {
    const db = makeFakeDb({
      existingCoupon: { code: '7777', amount: 75, type: 'amount_off', expires_at: '2030-01-01T00:00:00Z' },
    })

    await handleQrOptInMessage({
      db,
      currentOptInStatus: 'yes',
      ...baseArgs,
      now: new Date('2026-01-01T00:00:00Z'),
    })

    expect(db.calls['contact_coupons.insert']).toBeUndefined()
    const text = engineSendTextMock.mock.calls[0][0].text as string
    expect(text).toContain('WELCOME-7777')
  })

  it('consentSource="keyword" (unowned/no tag) records a keyword opt-in, not a qr one', async () => {
    const db = makeFakeDb()

    await handleQrOptInMessage({
      db,
      currentOptInStatus: 'pending',
      ...baseArgs,
      source: 'keyword',
      consentSource: 'keyword',
    })

    expect(recordOptInMock).toHaveBeenCalledWith(db, expect.objectContaining({ source: 'keyword', channel: 'keyword' }))
  })
})
