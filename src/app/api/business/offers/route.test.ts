import { describe, it, expect, beforeEach, vi } from 'vitest'

const state = vi.hoisted(() => ({
  user: null as { id: string; email?: string } | null,
  membership: null as { business_id: string; role: string } | null,
  consentSettingsRow: null as Record<string, unknown> | null,
  upsertError: null as { code?: string; message: string } | null,
  // P0 Part D: canUseOffers gate — defaults to 'business' so every
  // existing test (none of which care about the plan) is unaffected.
  businessPlan: 'business' as string,
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user }, error: null }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({
            limit: () => ({
              maybeSingle: async () => ({ data: state.membership, error: null }),
            }),
          }),
        }),
      }),
    }),
  }),
}))

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'businesses') {
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({
                data: { plan: state.businessPlan, status: 'active', trial_ends_at: null },
                error: null,
              }),
            }),
          }),
        }
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.consentSettingsRow, error: null }) }) }),
        upsert: async () => ({ error: state.upsertError }),
      }
    },
  }),
}))

// A plain Request has no `.nextUrl` — the GET handler needs it for
// ?businessId=, so build a minimal stand-in instead of a real Request.
function makeRequest(method: string, body?: unknown, search = '') {
  return {
    method,
    nextUrl: new URL(`http://x/api/business/offers${search}`),
    json: async () => body,
  } as never
}

const VALID_BODY = {
  welcomeOfferEnabled: true,
  welcomeOfferType: 'amount_off',
  welcomeOfferValue: 50,
  couponPrefix: 'WELC',
  couponValidityDays: 30,
  qrTag: 'counter1',
}

describe('GET /api/business/offers', () => {
  beforeEach(() => {
    state.user = null
    state.membership = null
    state.consentSettingsRow = null
  })

  it('403s a staff caller', async () => {
    state.user = { id: 'staff-1', email: 'staff@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'staff' }
    const { GET } = await import('./route')
    const res = await GET(makeRequest('GET'))
    expect(res.status).toBe(403)
  })

  it('returns defaults for an owner with no saved row', async () => {
    state.user = { id: 'owner-1', email: 'owner@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    const { GET } = await import('./route')
    const res = await GET(makeRequest('GET'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.settings.welcomeOfferEnabled).toBe(false)
  })

  it('allows a manager (RBAC v2)', async () => {
    state.user = { id: 'manager-1', email: 'manager@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'manager' }
    const { GET } = await import('./route')
    const res = await GET(makeRequest('GET'))
    expect(res.status).toBe(200)
  })
})

describe('POST /api/business/offers', () => {
  beforeEach(() => {
    state.user = null
    state.membership = null
    state.upsertError = null
    state.businessPlan = 'business'
  })

  it('403s a staff caller', async () => {
    state.user = { id: 'staff-1', email: 'staff@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'staff' }
    const { POST } = await import('./route')
    const res = await POST(makeRequest('POST', VALID_BODY))
    expect(res.status).toBe(403)
  })

  it('400s an invalid offer value', async () => {
    state.user = { id: 'owner-1', email: 'owner@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    const { POST } = await import('./route')
    const res = await POST(makeRequest('POST', { ...VALID_BODY, welcomeOfferValue: -5 }))
    expect(res.status).toBe(400)
  })

  it('saves valid input for an owner', async () => {
    state.user = { id: 'owner-1', email: 'owner@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    const { POST } = await import('./route')
    const res = await POST(makeRequest('POST', VALID_BODY))
    expect(res.status).toBe(200)
  })

  it('409s a taken QR tag', async () => {
    state.user = { id: 'owner-1', email: 'owner@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    state.upsertError = { code: '23505', message: 'duplicate key value violates unique constraint' }
    const { POST } = await import('./route')
    const res = await POST(makeRequest('POST', VALID_BODY))
    expect(res.status).toBe(409)
  })

  it('403s an owner on a plan below business (P0 Part D)', async () => {
    state.user = { id: 'owner-1', email: 'owner@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    state.businessPlan = 'smart'
    const { POST } = await import('./route')
    const res = await POST(makeRequest('POST', VALID_BODY))
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.error).toMatch(/upgrade/i)
  })
})
