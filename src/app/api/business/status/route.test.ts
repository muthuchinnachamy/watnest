import { describe, it, expect, beforeEach, vi } from 'vitest'

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  membership: null as { business_id: string } | null,
  business: null as { id: string; name: string; status: string } | null,
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user } }),
    },
  }),
}))

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () =>
            table === 'business_users'
              ? { data: state.membership, error: null }
              : { data: state.business, error: null },
        }),
      }),
    }),
  }),
}))

const { GET } = await import('./route')

describe('GET /api/business/status', () => {
  beforeEach(() => {
    state.user = null
    state.membership = null
    state.business = null
  })

  it('returns business: null for a signed-out caller', async () => {
    const body = await (await GET()).json()
    expect(body.business).toBeNull()
  })

  it('returns business: null for a platform admin with no business_users row', async () => {
    state.user = { id: 'admin-1' }
    state.membership = null
    const body = await (await GET()).json()
    expect(body.business).toBeNull()
  })

  it("returns the caller's own business status", async () => {
    state.user = { id: 'owner-1' }
    state.membership = { business_id: 'biz-1' }
    state.business = { id: 'biz-1', name: 'Shop', status: 'suspended' }
    const body = await (await GET()).json()
    expect(body.business).toEqual({ id: 'biz-1', name: 'Shop', status: 'suspended' })
  })
})
