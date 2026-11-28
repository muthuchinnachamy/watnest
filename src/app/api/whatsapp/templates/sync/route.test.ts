import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const state = vi.hoisted(() => ({
  user: null as { id: string; email?: string } | null,
  membership: null as { business_id: string; role: string } | null,
  ownerUserIdByBusiness: {} as Record<string, string | null>,
  insertedRows: [] as Array<Record<string, unknown>>,
  existingTemplateId: null as string | null,
}))

// requireBusinessAccess's two queries chain a different number of
// .eq() calls depending on the path (own-business: 2, businessId
// provided: 3) — a recursive chainable handles either depth.
function chainable(result: unknown): Record<string, unknown> {
  const obj: Record<string, unknown> = {
    eq: () => obj,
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

vi.mock('@/lib/flows/admin-client', () => ({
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
      // message_templates
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: state.existingTemplateId ? { id: state.existingTemplateId } : null,
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        }),
        insert: async (row: Record<string, unknown>) => {
          state.insertedRows.push(row)
          return { error: null }
        },
        update: () => ({ eq: async () => ({ error: null }) }),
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

describe('POST /api/whatsapp/templates/sync', () => {
  beforeEach(() => {
    state.user = null
    state.membership = null
    state.ownerUserIdByBusiness = {}
    state.insertedRows = []
    state.existingTemplateId = null
    getWhatsAppClient.mockReset()
    getWhatsAppClient.mockResolvedValue({ token: 'meta-token', wabaId: 'waba-1' })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          data: [{ id: 'tpl-1', name: 'offer_image_v2', language: 'en', status: 'APPROVED', category: 'MARKETING', components: [] }],
        }),
      })),
    )
    delete process.env.PLATFORM_ADMIN_EMAILS
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('401s an unauthenticated request', async () => {
    const { POST } = await import('./route')
    const res = await POST(postRequest({}))
    expect(res.status).toBe(401)
  })

  it('403s a staff caller (not an owner, not a platform admin)', async () => {
    state.user = { id: 'staff-1', email: 'staff@shop.test' }
    state.membership = null
    const { POST } = await import('./route')
    const res = await POST(postRequest({}))
    expect(res.status).toBe(403)
  })

  it('syncs the caller\'s own business and writes rows under their own user_id', async () => {
    state.user = { id: 'owner-1', email: 'owner@shop.test' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    const { POST } = await import('./route')
    const res = await POST(postRequest({}))
    expect(res.status).toBe(200)
    expect(getWhatsAppClient).toHaveBeenCalledWith(expect.anything(), { businessId: 'biz-1' })
    expect(state.insertedRows).toEqual([expect.objectContaining({ user_id: 'owner-1', name: 'offer_image_v2' })])
  })

  it('403s a non-admin trying to sync a different business by passing businessId', async () => {
    state.user = { id: 'owner-1', email: 'owner@shop.test' }
    state.membership = null // the owner-of-that-business lookup finds no row
    const { POST } = await import('./route')
    const res = await POST(postRequest({ businessId: 'biz-OTHER' }))
    expect(res.status).toBe(403)
  })

  it('lets a platform admin sync any business, writing rows under that business owner\'s user_id', async () => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@platform.test'
    state.user = { id: 'admin-1', email: 'admin@platform.test' }
    state.ownerUserIdByBusiness['biz-TARGET'] = 'owner-of-target'
    const { POST } = await import('./route')
    const res = await POST(postRequest({ businessId: 'biz-TARGET' }))
    expect(res.status).toBe(200)
    expect(getWhatsAppClient).toHaveBeenCalledWith(expect.anything(), { businessId: 'biz-TARGET' })
    expect(state.insertedRows).toEqual([expect.objectContaining({ user_id: 'owner-of-target' })])
  })

  it('400s a platform admin targeting a business with no owner', async () => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@platform.test'
    state.user = { id: 'admin-1', email: 'admin@platform.test' }
    state.ownerUserIdByBusiness['biz-ORPHAN'] = null
    const { POST } = await import('./route')
    const res = await POST(postRequest({ businessId: 'biz-ORPHAN' }))
    expect(res.status).toBe(400)
  })
})
