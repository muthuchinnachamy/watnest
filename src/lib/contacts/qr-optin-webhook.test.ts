import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const engineSendTextMock = vi.fn().mockResolvedValue({ whatsapp_message_id: 'm1' })
vi.mock('@/lib/automations/meta-send', () => ({ engineSendText: engineSendTextMock }))

const recordOptInMock = vi.fn().mockResolvedValue({})
vi.mock('./consent', () => ({ recordOptIn: recordOptInMock }))

const { handleQrOptInMessage } = await import('./qr-optin-webhook')
const { DEFAULT_QR_REPLIES } = await import('./consent-settings')

function makeFakeDb(opts: { existingCoupon?: { code: string; amount: number } | null; tagRow?: { id: string } | null } = {}) {
  const calls: Record<string, unknown[]> = {}
  const record = (table: string, payload: unknown) => {
    calls[table] = calls[table] ?? []
    calls[table].push(payload)
  }
  let couponRow = opts.existingCoupon ?? null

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
            maybeSingle: async () => ({ data: couponRow, error: null }),
          }),
        }),
        insert: (payload: unknown) => ({
          select: () => ({
            single: async () => {
              record('contact_coupons.insert', payload)
              couponRow = { code: (payload as { code: string }).code, amount: (payload as { amount: number }).amount }
              return { data: couponRow, error: null }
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
      { user_id: 'user-1', contact_id: 'contact-1', source: 'counter', code: expect.any(String), amount: 75 },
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
})
