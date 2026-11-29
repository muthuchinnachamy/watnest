import { describe, it, expect, vi, beforeEach } from 'vitest'

const state = vi.hoisted(() => ({
  getUserResult: { data: { user: null as { id: string; email?: string } | null }, error: null as { message: string } | null },
  updateUserByIdMock: vi.fn(async (_userId: string, _attrs: unknown) => ({ data: {} as unknown, error: null as { message: string } | null })),
  invitesUpdateCalls: [] as Record<string, unknown>[],
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => state.getUserResult },
  }),
}))

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    auth: { admin: { updateUserById: (userId: string, attrs: unknown) => state.updateUserByIdMock(userId, attrs) } },
    from: () => ({
      update: (payload: Record<string, unknown>) => ({
        eq: (col1: string, val1: unknown) => ({
          eq: async (col2: string, val2: unknown) => {
            state.invitesUpdateCalls.push({ payload, [col1]: val1, [col2]: val2 })
            return { data: null, error: null }
          },
        }),
      }),
    }),
  }),
}))

const { POST } = await import('./route')

function makeRequest(body: unknown): Request {
  return new Request('http://localhost/api/auth/accept-invite', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('POST /api/auth/accept-invite', () => {
  beforeEach(() => {
    state.getUserResult = { data: { user: null }, error: null }
    state.updateUserByIdMock.mockReset()
    state.updateUserByIdMock.mockResolvedValue({ data: {}, error: null })
    state.invitesUpdateCalls.length = 0
  })

  it('rejects a password under 6 characters before even checking the session', async () => {
    const res = await POST(makeRequest({ password: 'abc' }) as never)
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toMatch(/at least 6/i)
  })

  it('returns an error when there is no session — never a fake success', async () => {
    state.getUserResult = { data: { user: null }, error: { message: 'invalid JWT' } }
    const res = await POST(makeRequest({ password: 'longenough' }) as never)
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.error).toMatch(/expired|used/i)
    expect(state.updateUserByIdMock).not.toHaveBeenCalled()
  })

  it('surfaces the Admin API error instead of swallowing it', async () => {
    state.getUserResult = { data: { user: { id: 'user-1', email: 'owner@shop.com' } }, error: null }
    state.updateUserByIdMock.mockResolvedValue({ data: null, error: { message: 'Password is too weak' } })

    const res = await POST(makeRequest({ password: 'longenough' }) as never)
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe('Password is too weak')
  })

  it('sets the password and confirms the email, and marks the invite accepted', async () => {
    state.getUserResult = { data: { user: { id: 'user-1', email: 'owner@shop.com' } }, error: null }

    const res = await POST(makeRequest({ password: 'longenough' }) as never)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ success: true, email: 'owner@shop.com' })

    expect(state.updateUserByIdMock).toHaveBeenCalledWith('user-1', {
      password: 'longenough',
      email_confirm: true,
    })
    expect(state.invitesUpdateCalls).toEqual([
      { payload: { status: 'accepted', accepted_at: expect.any(String) }, invited_user_id: 'user-1', status: 'pending' },
    ])
  })
})
