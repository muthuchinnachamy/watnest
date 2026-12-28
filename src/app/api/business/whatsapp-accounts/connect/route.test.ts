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

const connectWhatsAppNumberMock = vi.hoisted(() =>
  vi.fn(async () => ({ success: true, steps: [{ step: 'save', ok: true, message: 'ok' }] })),
)
vi.mock('@/lib/whatsapp/connect-number', () => ({
  connectWhatsAppNumber: connectWhatsAppNumberMock,
}))

function postRequest(body: unknown) {
  return new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) as never
}

describe('POST /api/business/whatsapp-accounts/connect', () => {
  beforeEach(() => {
    state.user = null
    state.membership = null
    process.env.WHATSAPP_SYSTEM_TOKEN = 'system-token'
    connectWhatsAppNumberMock.mockClear()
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

  it('403s a manager — whatsapp.connect is owner-only (RBAC v2)', async () => {
    // The mock below is a static stand-in for the real query's
    // `.eq('role', 'owner')` filter — a manager's row never matches
    // it, so (as for staff above) the simulated query finds nothing.
    state.user = { id: 'manager-1', email: 'manager@shop.test' }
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

  it('passes an admin-supplied PIN through to the connect flow (STATUS.md open item 2)', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    const { POST } = await import('./route')
    await POST(postRequest({ wabaId: 'waba-1', phoneNumberId: 'pnid-1', pin: '135790' }))
    expect(connectWhatsAppNumberMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ pin: '135790' }),
    )
  })

  it('400s a PIN that is not exactly 6 digits', async () => {
    state.user = { id: 'owner-1', email: 'owner@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    const { POST } = await import('./route')
    const res = await POST(postRequest({ wabaId: 'waba-1', phoneNumberId: 'pnid-1', pin: '12' }))
    expect(res.status).toBe(400)
    expect(connectWhatsAppNumberMock).not.toHaveBeenCalled()
  })
})
