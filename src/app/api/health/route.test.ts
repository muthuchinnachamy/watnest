import { describe, it, expect, vi, beforeEach } from 'vitest'

const state = vi.hoisted(() => ({ selectError: null as { message: string } | null }))

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        limit: () => Promise.resolve({ error: state.selectError }),
      }),
    }),
  }),
}))

const { GET } = await import('./route')

describe('GET /api/health', () => {
  beforeEach(() => {
    state.selectError = null
  })

  it('returns ok:true, db:connected, and a version when the DB is reachable', async () => {
    const res = await GET()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.db).toBe('connected')
    expect(typeof body.version).toBe('string')
    expect(body.version.length).toBeGreaterThan(0)
  })

  it('returns ok:false, db:unreachable, and a 503 when the DB query errors', async () => {
    state.selectError = { message: 'connection refused' }
    const res = await GET()
    const body = await res.json()
    expect(res.status).toBe(503)
    expect(body.ok).toBe(false);
    expect(body.db).toBe('unreachable')
  })

  it('never includes anything secret-shaped in the response', async () => {
    const res = await GET()
    const text = await res.text()
    expect(text).not.toMatch(/service_role|SUPABASE_SERVICE_ROLE_KEY|ENCRYPTION_KEY|META_APP_SECRET/i)
  })
})
