import { describe, it, expect, beforeEach, vi } from 'vitest'

const state = vi.hoisted(() => ({
  user: null as { id: string; email?: string } | null,
  membership: null as { business_id: string; role: string } | null,
  updateCalls: [] as Record<string, unknown>[],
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
      if (table === 'businesses') {
        return {
          update: (payload: Record<string, unknown>) => {
            state.updateCalls.push(payload)
            return { eq: async () => ({ error: null }) }
          },
        }
      }
      return { insert: async () => ({ error: null }) }
    },
  }),
}))

function reset() {
  state.user = null
  state.membership = null
  state.updateCalls = []
}

function req(body: unknown) {
  return new Request('http://x', { method: 'PATCH', body: JSON.stringify(body) }) as never
}

describe('PATCH /api/business/settings', () => {
  beforeEach(reset)

  it('401s an unauthenticated request', async () => {
    const { PATCH } = await import('./route')
    const res = await PATCH(req({ staffSeeAllChats: false }))
    expect(res.status).toBe(401)
  })

  it('403s a staff caller — business.settings is owner/manager only (RBAC v2)', async () => {
    state.user = { id: 'staff-1' }
    state.membership = { business_id: 'biz-1', role: 'staff' }
    const { PATCH } = await import('./route')
    const res = await PATCH(req({ staffSeeAllChats: false }))
    expect(res.status).toBe(403)
  })

  it('allows a manager to flip staffSeeAllChats off', async () => {
    state.user = { id: 'manager-1' }
    state.membership = { business_id: 'biz-1', role: 'manager' }
    const { PATCH } = await import('./route')
    const res = await PATCH(req({ staffSeeAllChats: false }))
    expect(res.status).toBe(200)
    expect(state.updateCalls).toEqual([{ staff_see_all_chats: false }])
  })
})
