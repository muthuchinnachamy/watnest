import { describe, it, expect, beforeEach, vi } from 'vitest'

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  membership: null as { business_id: string; role: string } | null,
  contacts: [] as Record<string, unknown>[],
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({
            limit: () => ({ maybeSingle: async () => ({ data: state.membership, error: null }) }),
          }),
        }),
      }),
    }),
  }),
}))

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table !== 'contacts') throw new Error(`unexpected table: ${table}`)
      return {
        select: () => ({
          eq: () => ({
            order: async () => ({ data: state.contacts, error: null }),
          }),
        }),
      }
    },
  }),
}))

function reset() {
  state.user = null
  state.membership = null
  state.contacts = []
}

describe('GET /api/contacts/export', () => {
  beforeEach(reset)

  it('401s an unauthenticated request', async () => {
    const { GET } = await import('./route')
    const res = await GET()
    expect(res.status).toBe(401)
  })

  it('403s a staff caller — contacts.export is owner/manager only (RBAC v2)', async () => {
    state.user = { id: 'staff-1' }
    state.membership = { business_id: 'biz-1', role: 'staff' }
    const { GET } = await import('./route')
    const res = await GET()
    expect(res.status).toBe(403)
  })

  it('returns a CSV for a manager', async () => {
    state.user = { id: 'manager-1' }
    state.membership = { business_id: 'biz-1', role: 'manager' }
    state.contacts = [{ phone: '+919876543210', name: 'A, B', email: null, company: null, opt_in_status: 'yes', created_at: '2026-01-01' }]
    const { GET } = await import('./route')
    const res = await GET()
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toMatch(/text\/csv/)
    const text = await res.text()
    expect(text).toContain('phone,name,email,company,opt_in_status,created_at')
    expect(text).toContain('+919876543210')
    expect(text).toContain('"A, B"')
  })
})
