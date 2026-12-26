import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { inviteBusinessMember } from './invite'

function makeDb(opts: { inviteError?: { message: string } } = {}) {
  const inviteUserByEmail = vi.fn(async () =>
    opts.inviteError
      ? { error: opts.inviteError, data: null }
      : { error: null, data: { user: { id: 'user-1' } } }
  )
  const listUsers = vi.fn(async () => ({ data: { users: [] } }))
  const upsert = vi.fn(async () => ({ error: null }))
  const insert = vi.fn(async () => ({ error: null }))

  const db = {
    auth: { admin: { inviteUserByEmail, listUsers } },
    from: () => ({ upsert, insert }),
  } as never

  return { db, inviteUserByEmail }
}

describe('inviteBusinessMember redirectTo (invite -> /accept-invite set-password flow)', () => {
  const originalSiteUrl = process.env.NEXT_PUBLIC_SITE_URL

  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_SITE_URL
  })

  afterEach(() => {
    if (originalSiteUrl === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
    else process.env.NEXT_PUBLIC_SITE_URL = originalSiteUrl
  })

  it('prefers NEXT_PUBLIC_SITE_URL over the request origin, pointed at /auth/confirm', async () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://watnest.homebutton.tech'
    const { db, inviteUserByEmail } = makeDb()

    await inviteBusinessMember({
      db,
      businessId: 'biz-1',
      email: 'owner@example.com',
      fullName: 'Owner',
      role: 'owner',
      invitedBy: 'admin-1',
      // A proxy that doesn't forward Host/X-Forwarded-* correctly
      // would make request.nextUrl.origin resolve to something like
      // this instead of the public domain — NEXT_PUBLIC_SITE_URL must
      // win regardless.
      redirectOrigin: 'http://127.0.0.1:3100',
    })

    expect(inviteUserByEmail).toHaveBeenCalledWith(
      'owner@example.com',
      expect.objectContaining({
        redirectTo: 'https://watnest.homebutton.tech/auth/confirm?next=/accept-invite',
      })
    )
  })

  it('falls back to the request origin when NEXT_PUBLIC_SITE_URL is unset', async () => {
    const { db, inviteUserByEmail } = makeDb()

    await inviteBusinessMember({
      db,
      businessId: 'biz-1',
      email: 'owner@example.com',
      fullName: 'Owner',
      role: 'owner',
      invitedBy: 'admin-1',
      redirectOrigin: 'https://watnest.homebutton.tech',
    })

    expect(inviteUserByEmail).toHaveBeenCalledWith(
      'owner@example.com',
      expect.objectContaining({
        redirectTo: 'https://watnest.homebutton.tech/auth/confirm?next=/accept-invite',
      })
    )
  })
})
