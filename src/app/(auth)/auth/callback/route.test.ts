import { describe, it, expect, vi, beforeEach } from 'vitest'

const exchangeCodeForSessionMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { exchangeCodeForSession: exchangeCodeForSessionMock },
  }),
}))

const { GET } = await import('./route')

function makeRequest(query: string): Request {
  return new Request(`http://localhost${query}`)
}

describe('GET /auth/callback', () => {
  beforeEach(() => {
    exchangeCodeForSessionMock.mockReset()
  })

  it('exchanges the code and redirects to a safe next path', async () => {
    exchangeCodeForSessionMock.mockResolvedValue({ error: null })
    const res = await GET(makeRequest('/auth/callback?code=abc123&next=/reset-password'))
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe('http://localhost/reset-password')
    expect(exchangeCodeForSessionMock).toHaveBeenCalledWith('abc123')
  })

  it('defaults to /dashboard when no next param is given', async () => {
    exchangeCodeForSessionMock.mockResolvedValue({ error: null })
    const res = await GET(makeRequest('/auth/callback?code=abc123'))
    expect(res.headers.get('location')).toBe('http://localhost/dashboard')
  })

  it('clamps an open-redirect next param to /dashboard', async () => {
    exchangeCodeForSessionMock.mockResolvedValue({ error: null })
    const res = await GET(makeRequest('/auth/callback?code=abc123&next=//evil.com'))
    expect(res.headers.get('location')).toBe('http://localhost/dashboard')
  })

  it('redirects to /login with an error when the exchange fails', async () => {
    exchangeCodeForSessionMock.mockResolvedValue({ error: { message: 'invalid code' } })
    const res = await GET(makeRequest('/auth/callback?code=bad&next=/reset-password'))
    expect(res.headers.get('location')).toBe('http://localhost/login?error=auth_callback_failed')
  })

  it('redirects to /login with an error when no code is present', async () => {
    const res = await GET(makeRequest('/auth/callback?next=/reset-password'))
    expect(res.headers.get('location')).toBe('http://localhost/login?error=auth_callback_failed')
    expect(exchangeCodeForSessionMock).not.toHaveBeenCalled()
  })
})
