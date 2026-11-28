import { describe, it, expect, beforeEach, vi } from 'vitest'

const state = vi.hoisted(() => ({
  user: null as { email: string } | null,
  demoBusinessId: 'biz-demo' as string | null,
  lead: null as Record<string, unknown> | null,
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
  }),
}))

vi.mock('@/lib/leads/demo-business', () => ({
  getDemoBusinessId: () => state.demoBusinessId,
}))

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table !== 'leads') throw new Error(`unexpected table: ${table}`)
      return {
        update: (payload: Record<string, unknown>) => ({
          eq: () => ({
            eq: () => ({
              select: () => ({
                maybeSingle: async () => {
                  if (!state.lead) return { data: null, error: null }
                  state.lead = { ...state.lead, ...payload }
                  return { data: state.lead, error: null }
                },
              }),
            }),
          }),
        }),
      }
    },
  }),
}))

function patchRequest(body: unknown) {
  return { json: async () => body } as never
}

describe('PATCH /api/admin/leads/[id]', () => {
  beforeEach(() => {
    state.user = null
    state.demoBusinessId = 'biz-demo'
    state.lead = { id: 'lead-1', stage: 'new', business_id: 'biz-demo' }
    delete process.env.PLATFORM_ADMIN_EMAILS
  })

  it('403s a non-admin', async () => {
    const { PATCH } = await import('./route')
    const res = await PATCH(patchRequest({ stage: 'called' }), { params: Promise.resolve({ id: 'lead-1' }) })
    expect(res.status).toBe(403)
  })

  it('400s an empty patch body', async () => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@example.com'
    state.user = { email: 'admin@example.com' }
    const { PATCH } = await import('./route')
    const res = await PATCH(patchRequest({}), { params: Promise.resolve({ id: 'lead-1' }) })
    expect(res.status).toBe(400)
  })

  it('400s an invalid stage value', async () => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@example.com'
    state.user = { email: 'admin@example.com' }
    const { PATCH } = await import('./route')
    const res = await PATCH(patchRequest({ stage: 'not-a-stage' }), { params: Promise.resolve({ id: 'lead-1' }) })
    expect(res.status).toBe(400)
  })

  it('404s when the lead is not found', async () => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@example.com'
    state.user = { email: 'admin@example.com' }
    state.lead = null
    const { PATCH } = await import('./route')
    const res = await PATCH(patchRequest({ stage: 'called' }), { params: Promise.resolve({ id: 'lead-1' }) })
    expect(res.status).toBe(404)
  })

  it('updates stage/assignee/notes and returns the updated lead', async () => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@example.com'
    state.user = { email: 'admin@example.com' }
    const { PATCH } = await import('./route')
    const res = await PATCH(
      patchRequest({ stage: 'called', notes: 'Called, interested', next_follow_up_date: '2026-02-01' }),
      { params: Promise.resolve({ id: 'lead-1' }) },
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.lead).toMatchObject({ stage: 'called', notes: 'Called, interested' })
  })

  it('records the converted business id (convert-to-business)', async () => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@example.com'
    state.user = { email: 'admin@example.com' }
    const { PATCH } = await import('./route')
    const res = await PATCH(
      patchRequest({ converted_business_id: '11111111-1111-4111-8111-111111111111', stage: 'paid' }),
      { params: Promise.resolve({ id: 'lead-1' }) },
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.lead.converted_business_id).toBe('11111111-1111-4111-8111-111111111111')
    expect(body.lead.stage).toBe('paid')
  })
})
