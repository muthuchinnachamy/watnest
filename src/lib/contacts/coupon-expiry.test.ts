import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { runCouponExpiryCron } from './coupon-expiry'

function makeFakeDb(rows: Record<string, unknown>[], error: { message: string } | null = null) {
  const calls: Record<string, unknown>[] = []
  const obj = {
    update: (patch: Record<string, unknown>) => {
      calls.push({ op: 'update', patch })
      return obj
    },
    lt: (col: string, val: unknown) => {
      calls.push({ op: 'lt', col, val })
      return obj
    },
    is: (col: string, val: unknown) => {
      calls.push({ op: 'is', col, val })
      return obj
    },
    select: () => obj,
    then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve({ data: error ? null : rows, error }).then(resolve, reject),
  }
  const from = vi.fn(() => obj)
  return { db: { from } as unknown as SupabaseClient, calls, from }
}

describe('runCouponExpiryCron', () => {
  it('marks every expired, unredeemed, not-yet-marked coupon and reports the count', async () => {
    const { db, calls, from } = makeFakeDb([{ id: 'c1' }, { id: 'c2' }])
    const now = new Date('2026-12-17T00:00:00Z')

    const result = await runCouponExpiryCron(db, now)

    expect(result).toEqual({ marked: 2 })
    expect(from).toHaveBeenCalledWith('contact_coupons')
    expect(calls).toContainEqual({ op: 'update', patch: { expired_marked_at: now.toISOString() } })
    expect(calls).toContainEqual({ op: 'lt', col: 'expires_at', val: now.toISOString() })
    expect(calls).toContainEqual({ op: 'is', col: 'redeemed_at', val: null })
    expect(calls).toContainEqual({ op: 'is', col: 'expired_marked_at', val: null })
  })

  it('reports 0 when nothing newly qualifies — safe to run twice in a row', async () => {
    const { db } = makeFakeDb([])
    expect(await runCouponExpiryCron(db)).toEqual({ marked: 0 })
  })

  it('throws with the db error message on failure', async () => {
    const { db } = makeFakeDb([], { message: 'connection reset' })
    await expect(runCouponExpiryCron(db)).rejects.toThrow(/connection reset/)
  })
})
