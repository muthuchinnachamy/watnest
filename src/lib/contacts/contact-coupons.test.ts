import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isCouponExpired, formatValidTill, findContactCouponsByCodeOrPhone, markCouponRedeemed } from './contact-coupons'

describe('isCouponExpired', () => {
  it('a null expires_at never expires', () => {
    expect(isCouponExpired(null)).toBe(false)
  })

  it('a future expires_at is not expired', () => {
    expect(isCouponExpired('2030-01-01T00:00:00Z', new Date('2026-01-01T00:00:00Z'))).toBe(false)
  })

  it('a past expires_at is expired', () => {
    expect(isCouponExpired('2020-01-01T00:00:00Z', new Date('2026-01-01T00:00:00Z'))).toBe(true)
  })
})

describe('formatValidTill', () => {
  it('formats as "D Mon"', () => {
    expect(formatValidTill('2026-12-05T00:00:00Z')).toMatch(/^\d{1,2} \w{3}$/)
  })
})

function makeFakeDb(opts: {
  couponsByCode?: Record<string, Record<string, unknown>[]>
  contactsByPhone?: Record<string, unknown>[]
  couponsByContactIds?: Record<string, unknown>[]
}) {
  const from = (table: string) => {
    if (table === 'contact_coupons') {
      let filterCode: string | undefined
      let usedIn = false
      const obj = {
        select: () => obj,
        eq: (col: string, val: unknown) => {
          if (col === 'code') filterCode = val as string
          return obj
        },
        in: () => {
          usedIn = true
          return obj
        },
        then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
          Promise.resolve({
            data: usedIn ? opts.couponsByContactIds ?? [] : filterCode ? opts.couponsByCode?.[filterCode] ?? [] : [],
            error: null,
          }).then(resolve, reject),
      }
      return obj
    }
    if (table === 'contacts') {
      const obj = {
        select: () => obj,
        eq: () => obj,
        ilike: () => obj,
        then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
          Promise.resolve({ data: opts.contactsByPhone ?? [], error: null }).then(resolve, reject),
      }
      return obj
    }
    throw new Error(`fake db: unexpected table "${table}"`)
  }
  return { from } as unknown as SupabaseClient
}

describe('findContactCouponsByCodeOrPhone', () => {
  it('returns [] for an empty query', async () => {
    const db = makeFakeDb({})
    expect(await findContactCouponsByCodeOrPhone(db, 'user-1', '   ')).toEqual([])
  })

  it('strips the prefix and matches on the trailing digits', async () => {
    const coupon = { id: 'c1', code: '4821', amount: 50, type: 'amount_off', expires_at: null, created_at: 'x' }
    const db = makeFakeDb({ couponsByCode: { '4821': [coupon] } })
    expect(await findContactCouponsByCodeOrPhone(db, 'user-1', 'WELCOME-4821')).toEqual([coupon])
  })

  it('falls back to a phone search when the query has no code shape', async () => {
    const coupon = { id: 'c1', code: '4821', amount: 50, type: 'amount_off', expires_at: null, created_at: 'x' }
    const db = makeFakeDb({ contactsByPhone: [{ id: 'contact-1' }], couponsByContactIds: [coupon] })
    expect(await findContactCouponsByCodeOrPhone(db, 'user-1', '9876543210')).toEqual([coupon])
  })

  it('returns [] when the phone matches no contact', async () => {
    const db = makeFakeDb({ contactsByPhone: [] })
    expect(await findContactCouponsByCodeOrPhone(db, 'user-1', '9999999999')).toEqual([])
  })
})

/** Standalone fake db — simulates exactly one coupon row, with
 *  `.is('redeemed_at', null)` enforced server-side the way the real
 *  `.update(...).eq('id', id).is('redeemed_at', null)` filter would
 *  be: an update only "hits" when the row is still unredeemed. */
function makeRedeemFakeDb(row: Record<string, unknown>) {
  let current = { ...row }
  const from = (table: string) => {
    if (table !== 'contact_coupons') throw new Error(`fake db: unexpected table "${table}"`)
    let updatePatch: Record<string, unknown> | undefined
    let requireUnredeemed = false
    const obj = {
      update: (patch: Record<string, unknown>) => {
        updatePatch = patch
        return obj
      },
      eq: () => obj,
      is: (col: string, val: null) => {
        if (col === 'redeemed_at' && val === null) requireUnredeemed = true
        return obj
      },
      select: () => obj,
      maybeSingle: async () => {
        if (!updatePatch) return { data: current, error: null }
        if (requireUnredeemed && current.redeemed_at != null) return { data: null, error: null }
        current = { ...current, ...updatePatch }
        return { data: current, error: null }
      },
    }
    return obj
  }
  return { from } as unknown as SupabaseClient
}

describe('markCouponRedeemed', () => {
  it('marks an unredeemed coupon redeemed and returns the updated row', async () => {
    const db = makeRedeemFakeDb({ id: 'c1', code: '4821', amount: 50, type: 'amount_off', expires_at: null, redeemed_at: null, redeemed_by: null })
    const result = await markCouponRedeemed(db, { id: 'c1', redeemedBy: 'profile-1', now: new Date('2026-01-05T00:00:00Z') })
    expect(result.updated).toBe(true)
    expect(result.coupon).toEqual(
      expect.objectContaining({ redeemed_at: '2026-01-05T00:00:00.000Z', redeemed_by: 'profile-1' }),
    )
  })

  it('a second attempt on an already-redeemed coupon does not re-redeem it', async () => {
    const db = makeRedeemFakeDb({ id: 'c1', code: '4821', amount: 50, type: 'amount_off', expires_at: null, redeemed_at: '2026-01-01T00:00:00Z', redeemed_by: 'profile-1' })
    const result = await markCouponRedeemed(db, { id: 'c1', redeemedBy: 'profile-2' })
    expect(result.updated).toBe(false)
    expect(result.coupon).toBeUndefined()
  })
})
