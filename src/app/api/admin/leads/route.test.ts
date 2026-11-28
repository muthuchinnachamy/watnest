import { describe, it, expect, beforeEach, vi } from 'vitest'

const state = vi.hoisted(() => ({
  user: null as { email: string } | null,
  demoBusinessId: 'biz-demo' as string | null,
  leads: [] as Record<string, unknown>[],
  businessUsers: [] as { user_id: string }[],
  profiles: [] as { id: string; user_id?: string; full_name: string; email: string }[],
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
      if (table === 'leads') {
        return {
          select: () => ({ eq: () => ({ order: async () => ({ data: state.leads, error: null }) }) }),
        }
      }
      if (table === 'business_users') {
        return { select: () => ({ eq: async () => ({ data: state.businessUsers, error: null }) }) }
      }
      if (table === 'profiles') {
        return { select: () => ({ in: async () => ({ data: state.profiles, error: null }) }) }
      }
      throw new Error(`unexpected table: ${table}`)
    },
  }),
}))

describe('GET /api/admin/leads', () => {
  beforeEach(() => {
    state.user = null
    state.demoBusinessId = 'biz-demo'
    state.leads = []
    state.businessUsers = []
    state.profiles = []
  })

  it('403s a non-admin', async () => {
    state.user = { email: 'nobody@example.com' }
    const { GET } = await import('./route')
    const res = await GET()
    expect(res.status).toBe(403)
  })

  it('returns configured:false when DEMO_BUSINESS_ID is unset', async () => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@example.com'
    state.user = { email: 'admin@example.com' }
    state.demoBusinessId = null
    const { GET } = await import('./route')
    const res = await GET()
    const body = await res.json()
    expect(body.configured).toBe(false)
    expect(body.leads).toEqual([])
    delete process.env.PLATFORM_ADMIN_EMAILS
  })

  it('joins each lead to its assignee profile and returns the staff roster', async () => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@example.com'
    state.user = { email: 'admin@example.com' }
    state.leads = [{ id: 'lead-1', assignee_user_id: 'profile-1', name: 'Priya', phone: '+91900' }]
    state.businessUsers = [{ user_id: 'auth-user-1' }]
    state.profiles = [{ id: 'profile-1', user_id: 'auth-user-1', full_name: 'Sales Rep', email: 's@x.com' }]

    const { GET } = await import('./route')
    const res = await GET()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.configured).toBe(true)
    expect(body.leads[0].assignee).toMatchObject({ id: 'profile-1', full_name: 'Sales Rep' })
    expect(body.staff).toHaveLength(1)
    delete process.env.PLATFORM_ADMIN_EMAILS
  })
})
