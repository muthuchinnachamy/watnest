import { describe, it, expect, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { requireBusinessAccess } from './access'

// T9's /api/reports route is the first caller that makes "staff
// cannot open /reports" an explicit, spec-named requirement — this
// locks down requireBusinessAccess's existing staff-blocking
// behavior (shared with /api/business/offers etc.) against regression.

type Row = Record<string, unknown>

function makeFakeDb(businessUsers: Row[]) {
  function from() {
    const filters: ((r: Row) => boolean)[] = []
    const builder = {
      select: () => builder,
      eq: (col: string, val: unknown) => {
        filters.push((r) => r[col] === val)
        return builder
      },
      maybeSingle: async () => {
        const matched = businessUsers.filter((r) => filters.every((f) => f(r)))
        return { data: matched[0] ?? null, error: null }
      },
    }
    return builder
  }
  return { from } as unknown as SupabaseClient
}

const BIZ = 'biz-1'
const ORIGINAL_ADMIN_EMAILS = process.env.PLATFORM_ADMIN_EMAILS

describe('requireBusinessAccess', () => {
  afterEach(() => {
    if (ORIGINAL_ADMIN_EMAILS === undefined) delete process.env.PLATFORM_ADMIN_EMAILS
    else process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL_ADMIN_EMAILS
  })

  it('denies a staff member their own business — no owner row to match', async () => {
    delete process.env.PLATFORM_ADMIN_EMAILS
    const db = makeFakeDb([{ business_id: BIZ, user_id: 'staff-1', role: 'staff' }])
    const caller = await requireBusinessAccess(db, { id: 'staff-1', email: 'staff@shop.com' })
    expect(caller).toBeNull()
  })

  it('denies a staff member even when they explicitly pass their own business id', async () => {
    delete process.env.PLATFORM_ADMIN_EMAILS
    const db = makeFakeDb([{ business_id: BIZ, user_id: 'staff-1', role: 'staff' }])
    const caller = await requireBusinessAccess(db, { id: 'staff-1', email: 'staff@shop.com' }, BIZ)
    expect(caller).toBeNull()
  })

  it('allows the owner their own business with no businessId param', async () => {
    delete process.env.PLATFORM_ADMIN_EMAILS
    const db = makeFakeDb([{ business_id: BIZ, user_id: 'owner-1', role: 'owner' }])
    const caller = await requireBusinessAccess(db, { id: 'owner-1', email: 'owner@shop.com' })
    expect(caller).toEqual({ userId: 'owner-1', businessId: BIZ, isPlatformAdmin: false })
  })

  it('allows a platform admin any business id without a business_users row of their own', async () => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@watnest.com'
    const db = makeFakeDb([])
    const caller = await requireBusinessAccess(db, { id: 'admin-1', email: 'admin@watnest.com' }, BIZ)
    expect(caller).toEqual({ userId: 'admin-1', businessId: BIZ, isPlatformAdmin: true })
  })
})
