import { describe, it, expect, beforeEach, vi } from 'vitest'

const state = vi.hoisted(() => ({
  user: null as { id: string; email?: string } | null,
  membership: null as { business_id: string; role: string } | null,
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user }, error: null }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: state.membership, error: null }),
          }),
        }),
      }),
    }),
  }),
}))

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({}),
}))

vi.mock('@/lib/whatsapp/connect-number', () => ({
  connectWhatsAppNumber: vi.fn(async () => ({ success: true, steps: [{ step: 'save', ok: true, message: 'ok' }] })),
}))

function postRequest(body: unknown) {
  return new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) as never
}

describe('POST /api/business/whatsapp-accounts/connect', () => {
  beforeEach(() => {
    state.user = null
    state.membership = null
    process.env.WHATSAPP_SYSTEM_TOKEN = 'system-token'
  })

  it('403s an unauthenticated request', async () => {
    const { POST } = await import('./route')
    const res = await POST(postRequest({ wabaId: 'w', phoneNumberId: 'p' }))
    expect(res.status).toBe(401)
  })

  it('403s staff — not an owner and not a platform admin', async () => {
    state.user = { id: 'staff-1', email: 'staff@shop.test' }
    state.membership = null
    const { POST } = await import('./route')
    const res = await POST(postRequest({ wabaId: 'w', phoneNumberId: 'p' }))
    expect(res.status).toBe(403)
  })

  it('400s invalid input for an owner caller', async () => {
    state.user = { id: 'owner-1', email: 'owner@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    const { POST } = await import('./route')
    const res = await POST(postRequest({ wabaId: '', phoneNumberId: 'p' }))
    expect(res.status).toBe(400)
  })

  it('runs the connect flow for an owner and returns 200 on success', async () => {
    state.user = { id: 'owner-1', email: 'owner@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    const { POST } = await import('./route')
    const res = await POST(postRequest({ wabaId: 'waba-1', phoneNumberId: 'pnid-1' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
  })
})
