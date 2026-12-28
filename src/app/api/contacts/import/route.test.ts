import { describe, it, expect, beforeEach, vi } from 'vitest'

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  membership: null as { business_id: string; role: string } | null,
  existingPhones: [] as string[],
  insertedRows: [] as Record<string, unknown>[],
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
          eq: async () => ({ data: state.existingPhones.map((phone) => ({ phone })), error: null }),
        }),
        insert: (rows: Record<string, unknown> | Record<string, unknown>[]) => {
          const arr = Array.isArray(rows) ? rows : [rows]
          state.insertedRows.push(...arr)
          return { select: () => ({ data: arr.map((r, i) => ({ id: `c-${i}`, ...r })), error: null }) }
        },
      }
    },
  }),
}))

function postRequest(body: unknown) {
  return new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) as never
}

function reset() {
  state.user = null
  state.membership = null
  state.existingPhones = []
  state.insertedRows = []
}

describe('POST /api/contacts/import', () => {
  beforeEach(reset)

  it('401s an unauthenticated request', async () => {
    const { POST } = await import('./route')
    const res = await POST(postRequest({ rows: [{ phone: '9876543210' }] }))
    expect(res.status).toBe(401)
  })

  it('403s a staff caller — contacts.import is owner/manager only (RBAC v2)', async () => {
    state.user = { id: 'staff-1' }
    state.membership = { business_id: 'biz-1', role: 'staff' }
    const { POST } = await import('./route')
    const res = await POST(postRequest({ rows: [{ phone: '9876543210' }] }))
    expect(res.status).toBe(403)
  })

  it('allows a manager and dedupes against existing contacts', async () => {
    state.user = { id: 'manager-1' }
    state.membership = { business_id: 'biz-1', role: 'manager' }
    state.existingPhones = ['+919876543210']
    const { POST } = await import('./route')
    const res = await POST(
      postRequest({ rows: [{ phone: '9876543210', name: 'Dup' }, { phone: '9123456780', name: 'New' }] }),
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ created: 1, duplicates: 1, invalid: 0 })
    expect(state.insertedRows).toEqual([
      expect.objectContaining({ business_id: 'biz-1', phone: '+919123456780' }),
    ])
  })

  it('allows the owner too', async () => {
    state.user = { id: 'owner-1' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    const { POST } = await import('./route')
    const res = await POST(postRequest({ rows: [{ phone: '9876543210' }] }))
    expect(res.status).toBe(200)
  })

  it('400s an empty rows array', async () => {
    state.user = { id: 'owner-1' }
    state.membership = { business_id: 'biz-1', role: 'owner' }
    const { POST } = await import('./route')
    const res = await POST(postRequest({ rows: [] }))
    expect(res.status).toBe(400)
  })
})
