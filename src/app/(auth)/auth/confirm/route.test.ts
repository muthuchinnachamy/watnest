import { describe, it, expect, vi, beforeEach } from 'vitest'

const verifyOtpMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { verifyOtp: verifyOtpMock },
  }),
}))

const { GET } = await import('./route')

function makeRequest(query: string): Request {
  return new Request(`http://localhost${query}`)
}

describe('GET /auth/confirm', () => {
  beforeEach(() => {
    verifyOtpMock.mockReset()
  })

  it('verifies an invite token_hash and redirects to a safe next path', async () => {
    verifyOtpMock.mockResolvedValue({ error: null })
    const res = await GET(makeRequest('/auth/confirm?token_hash=abc123&type=invite&next=/accept-invite'))
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe('http://localhost/accept-invite')
    expect(verifyOtpMock).toHaveBeenCalledWith({ type: 'invite', token_hash: 'abc123' })
  })

  it('verifies a recovery token_hash and redirects to reset-password', async () => {
    verifyOtpMock.mockResolvedValue({ error: null })
    const res = await GET(makeRequest('/auth/confirm?token_hash=xyz789&type=recovery&next=/reset-password'))
    expect(res.headers.get('location')).toBe('http://localhost/reset-password')
    expect(verifyOtpMock).toHaveBeenCalledWith({ type: 'recovery', token_hash: 'xyz789' })
  })

  it('defaults to /dashboard when no next param is given', async () => {
    verifyOtpMock.mockResolvedValue({ error: null })
    const res = await GET(makeRequest('/auth/confirm?token_hash=abc123&type=invite'))
    expect(res.headers.get('location')).toBe('http://localhost/dashboard')
  })

  it('clamps an open-redirect next param to /dashboard', async () => {
    verifyOtpMock.mockResolvedValue({ error: null })
    const res = await GET(makeRequest('/auth/confirm?token_hash=abc123&type=invite&next=//evil.com'))
    expect(res.headers.get('location')).toBe('http://localhost/dashboard')
  })

  it('redirects to /login with an error when verifyOtp fails (expired/used link)', async () => {
    verifyOtpMock.mockResolvedValue({ error: { message: 'Token has expired or is invalid' } })
    const res = await GET(makeRequest('/auth/confirm?token_hash=bad&type=invite&next=/accept-invite'))
    expect(res.headers.get('location')).toBe('http://localhost/login?error=auth_confirm_failed')
  })

  it('redirects to /login with an error when token_hash or type is missing', async () => {
    const res = await GET(makeRequest('/auth/confirm?next=/accept-invite'))
    expect(res.headers.get('location')).toBe('http://localhost/login?error=auth_confirm_failed')
    expect(verifyOtpMock).not.toHaveBeenCalled()
  })

  it('prefers NEXT_PUBLIC_SITE_URL over the request origin for the redirect — a proxy that forwards the wrong Host would otherwise send the browser to an internal bind address', async () => {
    const original = process.env.NEXT_PUBLIC_SITE_URL
    process.env.NEXT_PUBLIC_SITE_URL = 'https://watnest.homebutton.tech'
    try {
      verifyOtpMock.mockResolvedValue({ error: null })
      const res = await GET(makeRequest('/auth/confirm?token_hash=abc123&type=invite&next=/accept-invite'))
      expect(res.headers.get('location')).toBe('https://watnest.homebutton.tech/accept-invite')
    } finally {
      if (original === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
      else process.env.NEXT_PUBLIC_SITE_URL = original
    }
  })
})
