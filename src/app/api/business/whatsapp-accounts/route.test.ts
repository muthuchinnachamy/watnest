import { describe, it, expect, beforeEach, vi } from 'vitest'

const state = vi.hoisted(() => ({
  user: null as { id: string; email?: string } | null,
  membership: null as { business_id: string; role: string } | null,
  account: null as Record<string, unknown> | null,
  updateCalls: [] as unknown[],
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.membership, error: null }) }) }) }),
    }),
  }),
}))

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.account, error: null }) }) }) }),
      update: (payload: unknown) => {
        state.updateCalls.push(payload)
        return { eq: async () => ({ error: null }) }
      },
    }),
  }),
}))

const getPhoneNumberStatus = vi.fn()
vi.mock('@/lib/whatsapp/meta-api', () => ({ getPhoneNumberStatus: (...args: unknown[]) => getPhoneNumberStatus(...args) }))

function makeRequest(search = '') {
  return { nextUrl: new URL(`http://x/api/business/whatsapp-accounts${search}`) } as never
}

describe('GET /api/business/whatsapp-accounts', () => {
  beforeEach(() => {
    state.user = { id: 'owner-1', email: 'owner@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    state.account = null
    state.updateCalls = []
    getPhoneNumberStatus.mockReset()
    process.env.WHATSAPP_SYSTEM_TOKEN = 'system-token'
  })

  it('returns account: null when nothing is connected yet', async () => {
    const { GET } = await import('./route')
    const res = await GET(makeRequest())
    expect(res.status).toBe(200)
    expect((await res.json()).account).toBeNull()
  })

  it('serves the cached row without calling Meta when health_checked_at is fresh', async () => {
    state.account = { phone_number_id: 'pnid-1', health_checked_at: new Date().toISOString(), status: 'CONNECTED' }
    const { GET } = await import('./route')
    const res = await GET(makeRequest())
    expect(res.status).toBe(200)
    expect(getPhoneNumberStatus).not.toHaveBeenCalled()
  })

  it('refreshes from Meta and persists it when the cache is stale', async () => {
    state.account = {
      phone_number_id: 'pnid-1',
      health_checked_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      status: 'CONNECTED',
      quality_rating: 'GREEN',
    }
    getPhoneNumberStatus.mockResolvedValue({ status: 'CONNECTED', quality_rating: 'YELLOW', name_status: 'APPROVED' })
    const { GET } = await import('./route')
    const res = await GET(makeRequest())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.account.quality_rating).toBe('YELLOW')
    expect(state.updateCalls).toHaveLength(1)
  })
})
