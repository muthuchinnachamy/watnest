import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { findQrTagOwner, buildForeignTagReplyText } from './qr-tag-routing'

function makeFakeDb(opts: {
  qrTagOwnerUserId?: string | null
  businessIdForOwner?: string | null
  businessName?: string | null
  displayPhone?: string | null
}) {
  const from = (table: string) => {
    if (table === 'consent_settings') {
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: opts.qrTagOwnerUserId ? { user_id: opts.qrTagOwnerUserId } : null, error: null }) }) }) }
    }
    if (table === 'business_users') {
      return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: opts.businessIdForOwner ? { business_id: opts.businessIdForOwner } : null, error: null }) }) }) }) }
    }
    if (table === 'businesses') {
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: opts.businessName ? { name: opts.businessName } : null, error: null }) }) }) }
    }
    if (table === 'whatsapp_accounts') {
      return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: opts.displayPhone ? { display_phone: opts.displayPhone } : null, error: null }) }) }) }) }
    }
    throw new Error(`fake db: unexpected table "${table}"`)
  }
  return { from } as unknown as SupabaseClient
}

describe('findQrTagOwner', () => {
  it('returns null when no business has registered this tag', async () => {
    const db = makeFakeDb({ qrTagOwnerUserId: null })
    expect(await findQrTagOwner(db, 'unknowntag')).toBeNull()
  })

  it('resolves the owning business, name, and digits-only phone', async () => {
    const db = makeFakeDb({
      qrTagOwnerUserId: 'user-2',
      businessIdForOwner: 'business-2',
      businessName: 'Second Shop',
      displayPhone: '+91 99999 99999',
    })
    expect(await findQrTagOwner(db, 'counter')).toEqual({
      userId: 'user-2',
      businessId: 'business-2',
      businessName: 'Second Shop',
      displayPhoneDigits: '919999999999',
    })
  })

  it('falls back to null phone digits when the business has no default WhatsApp number', async () => {
    const db = makeFakeDb({ qrTagOwnerUserId: 'user-2', businessIdForOwner: 'business-2', businessName: 'Second Shop' })
    const owner = await findQrTagOwner(db, 'counter')
    expect(owner?.displayPhoneDigits).toBeNull()
  })
})

describe('buildForeignTagReplyText', () => {
  it('includes a wa.me link when the other business has a phone number', () => {
    const text = buildForeignTagReplyText({ businessName: 'Second Shop', displayPhoneDigits: '919999999999' }, 'counter')
    expect(text).toBe(
      'This code is for Second Shop. Please message them here: https://wa.me/919999999999?text=OFFERS%20%23counter',
    )
  })

  it('omits the link when there is no phone number to point to', () => {
    const text = buildForeignTagReplyText({ businessName: 'Second Shop', displayPhoneDigits: null }, 'counter')
    expect(text).toBe('This code is for Second Shop.')
  })
})
