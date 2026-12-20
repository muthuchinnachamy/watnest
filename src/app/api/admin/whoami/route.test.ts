import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'

const state = vi.hoisted(() => ({
  user: null as { email?: string } | null,
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user } }),
    },
  }),
}))

const { GET } = await import('./route')

describe('GET /api/admin/whoami', () => {
  const originalAdmins = process.env.PLATFORM_ADMIN_EMAILS
  const originalLegacyFlag = process.env.LEGACY_WHATSAPP_CONFIG

  beforeEach(() => {
    state.user = null
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@homebutton.tech'
    delete process.env.LEGACY_WHATSAPP_CONFIG
  })

  afterAll(() => {
    process.env.PLATFORM_ADMIN_EMAILS = originalAdmins
    process.env.LEGACY_WHATSAPP_CONFIG = originalLegacyFlag
  })

  it('reports isAdmin:false and showLegacyWhatsappConfig:false for a non-admin with the flag unset', async () => {
    state.user = { email: 'owner@shop.com' }
    const body = await (await GET()).json()
    expect(body.isAdmin).toBe(false)
    expect(body.showLegacyWhatsappConfig).toBe(false)
  })

  it('shows the legacy tab for a non-admin when LEGACY_WHATSAPP_CONFIG=true', async () => {
    state.user = { email: 'owner@shop.com' }
    process.env.LEGACY_WHATSAPP_CONFIG = 'true'
    const body = await (await GET()).json()
    expect(body.isAdmin).toBe(false)
    expect(body.showLegacyWhatsappConfig).toBe(true)
  })

  it('always shows the legacy tab for a platform admin, flag unset', async () => {
    state.user = { email: 'admin@homebutton.tech' }
    const body = await (await GET()).json()
    expect(body.isAdmin).toBe(true)
    expect(body.showLegacyWhatsappConfig).toBe(true)
  })
})
