import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const state = vi.hoisted(() => ({
  user: null as { id: string; email?: string } | null,
  membership: null as { business_id: string; role: string } | null,
  ownerUserIdByBusiness: {} as Record<string, string | null>,
  insertedRows: [] as Array<Record<string, unknown>>,
}))

function chainable(result: unknown): Record<string, unknown> {
  const obj: Record<string, unknown> = {
    eq: () => obj,
    order: () => obj,
    limit: () => obj,
    maybeSingle: async () => result,
  }
  return obj
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
    from: () => ({
      select: () => chainable({ data: state.membership, error: null }),
    }),
  }),
}))

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'business_users') {
        return {
          select: () => ({
            eq: (_col: string, businessId: string) => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data:
                    state.ownerUserIdByBusiness[businessId] != null
                      ? { user_id: state.ownerUserIdByBusiness[businessId] }
                      : null,
                  error: null,
                }),
              }),
            }),
          }),
        }
      }
      if (table === 'audit_log') {
        return { insert: async () => ({ error: null }) }
      }
      // message_templates
      return {
        insert: (row: Record<string, unknown>) => {
          state.insertedRows.push(row)
          return {
            select: () => ({
              single: async () => ({ data: { id: 'row-1', ...row }, error: null }),
            }),
          }
        },
      }
    },
  }),
}))

const getWhatsAppClient = vi.fn()
vi.mock('@/lib/whatsapp/account-resolver', () => ({
  getWhatsAppClient: (...args: unknown[]) => getWhatsAppClient(...args),
}))

function postRequest(body: unknown) {
  return new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) as never
}

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Order Confirmation',
    category: 'Utility',
    language: 'en',
    headerType: 'none',
    bodyText: 'Hi {{1}}, your order {{2}} is confirmed.',
    bodyExamples: ['Priya', '#1042'],
    ...overrides,
  }
}

describe('POST /api/whatsapp/templates/create', () => {
  beforeEach(() => {
    state.user = null
    state.membership = null
    state.ownerUserIdByBusiness = {}
    state.insertedRows = []
    getWhatsAppClient.mockReset()
    getWhatsAppClient.mockResolvedValue({ token: 'meta-token', wabaId: 'waba-1' })
    delete process.env.PLATFORM_ADMIN_EMAILS
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('401s an unauthenticated request', async () => {
    const { POST } = await import('./route')
    const res = await POST(postRequest(validBody()))
    expect(res.status).toBe(401)
  })

  it('403s a staff caller', async () => {
    state.user = { id: 'staff-1', email: 'staff@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'staff' }
    const { POST } = await import('./route')
    const res = await POST(postRequest(validBody()))
    expect(res.status).toBe(403)
  })

  it('allows a manager (RBAC v2)', async () => {
    state.user = { id: 'manager-1', email: 'manager@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'manager' }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ id: 'tpl-99', status: 'PENDING' }) }) as unknown as Response),
    )
    const { POST } = await import('./route')
    const res = await POST(postRequest(validBody()))
    expect(res.status).toBe(200)
  })

  it('normalises the name and saves the template as Pending with Meta\'s id on success', async () => {
    state.user = { id: 'owner-1', email: 'owner@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ id: 'tpl-99', status: 'PENDING' }) }) as unknown as Response),
    )
    const { POST } = await import('./route')
    const res = await POST(postRequest(validBody()))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(state.insertedRows).toEqual([
      expect.objectContaining({
        user_id: 'owner-1',
        business_id: 'biz-1',
        name: 'order_confirmation',
        status: 'Pending',
        meta_template_id: 'tpl-99',
      }),
    ])
  })

  it('surfaces Meta\'s error and never saves a local row when Meta rejects the template', async () => {
    state.user = { id: 'owner-1', email: 'owner@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          ({
            ok: false,
            json: async () => ({
              error: { message: '(#100) Invalid parameter', error_user_msg: 'A template with this name already exists.' },
            }),
          }) as unknown as Response,
      ),
    )
    const { POST } = await import('./route')
    const res = await POST(postRequest(validBody()))
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toBe('(#100) Invalid parameter')
    expect(body.errorUserMsg).toBe('A template with this name already exists.')
    expect(state.insertedRows).toEqual([])
  })

  it('400s a body/examples mismatch before ever calling Meta', async () => {
    state.user = { id: 'owner-1', email: 'owner@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const { POST } = await import('./route')
    const res = await POST(postRequest(validBody({ bodyExamples: [] })))
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.field).toBe('bodyExamples')
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(state.insertedRows).toEqual([])
  })

  it('400s when WhatsApp is not configured for the business', async () => {
    state.user = { id: 'owner-1', email: 'owner@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    getWhatsAppClient.mockRejectedValue(new Error('No WhatsApp account found'))
    const { POST } = await import('./route')
    const res = await POST(postRequest(validBody()))
    expect(res.status).toBe(400)
  })
})
