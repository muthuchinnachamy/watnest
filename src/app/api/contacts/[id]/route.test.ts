import { describe, it, expect, beforeEach, vi } from 'vitest'

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  membership: null as { business_id: string; role: string } | null,
  deletedCount: 1,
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
        delete: () => ({
          eq: () => ({
            eq: async () => ({ error: null, count: state.deletedCount }),
          }),
        }),
      }
    },
  }),
}))

function reset() {
  state.user = null
  state.membership = null
  state.deletedCount = 1
}

function req() {
  return new Request('http://x', { method: 'DELETE' }) as never
}

describe('DELETE /api/contacts/[id]', () => {
  beforeEach(reset)

  it('401s an unauthenticated request', async () => {
    const { DELETE } = await import('./route')
    const res = await DELETE(req(), { params: Promise.resolve({ id: 'c-1' }) })
    expect(res.status).toBe(401)
  })

  it('403s a staff caller — contacts.delete is owner/manager only (RBAC v2)', async () => {
    state.user = { id: 'staff-1' }
    state.membership = { business_id: 'biz-1', role: 'staff' }
    const { DELETE } = await import('./route')
    const res = await DELETE(req(), { params: Promise.resolve({ id: 'c-1' }) })
    expect(res.status).toBe(403)
  })

  it('allows a manager to delete a contact in their own business', async () => {
    state.user = { id: 'manager-1' }
    state.membership = { business_id: 'biz-1', role: 'manager' }
    const { DELETE } = await import('./route')
    const res = await DELETE(req(), { params: Promise.resolve({ id: 'c-1' }) })
    expect(res.status).toBe(200)
  })

  it('404s when the contact does not belong to the caller\'s business', async () => {
    state.user = { id: 'owner-1' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    state.deletedCount = 0
    const { DELETE } = await import('./route')
    const res = await DELETE(req(), { params: Promise.resolve({ id: 'c-foreign' }) })
    expect(res.status).toBe(404)
  })
})
