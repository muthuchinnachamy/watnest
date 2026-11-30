import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const recordOptInMock = vi.fn().mockResolvedValue({})
vi.mock('./consent', () => ({ recordOptIn: recordOptInMock }))

const { handleGreetingMessage, resolveDemoVideoRef, recordDemoProspect } = await import('./demo-greeting-webhook')
const { YES_REPLY_TEXT, REPEAT_GREETING_TEXT, DEMO_VIDEO_CAPTION } = await import('./demo-greeting')

// Minimal chainable fake — only the exact (table, method) combinations
// this module actually calls. Anything unexpected throws immediately
// instead of silently returning undefined.
function makeFakeDb(opts: {
  appMediaRow?: { media_id: string; uploaded_at: string } | null
  tagRow?: { id: string } | null
} = {}) {
  const calls: Record<string, unknown[]> = {}
  const record = (table: string, payload: unknown) => {
    calls[table] = calls[table] ?? []
    calls[table].push(payload)
  }

  const from = (table: string) => {
    if (table === 'app_media') {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: opts.appMediaRow ?? null, error: null }),
            }),
          }),
        }),
        upsert: async (payload: unknown) => {
          record('app_media.upsert', payload)
          return { data: null, error: null }
        },
      }
    }
    if (table === 'tags') {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: opts.tagRow ?? null, error: null }),
            }),
          }),
        }),
        insert: (payload: unknown) => ({
          select: () => ({
            single: async () => {
              record('tags.insert', payload)
              return { data: { id: 'new-tag-id' }, error: null }
            },
          }),
        }),
      }
    }
    if (table === 'contact_tags') {
      return {
        upsert: async (payload: unknown) => {
          record('contact_tags.upsert', payload)
          return { data: null, error: null }
        },
      }
    }
    if (table === 'contacts') {
      return {
        update: (payload: unknown) => ({
          eq: async () => {
            record('contacts.update', payload)
            return { data: null, error: null }
          },
        }),
      }
    }
    throw new Error(`fake db: unexpected table "${table}"`)
  }

  return { from, calls } as unknown as SupabaseClient & { calls: Record<string, unknown[]> }
}

const baseArgs = {
  userId: 'user-1',
  businessId: 'biz-1',
  phoneNumberId: 'pnid-1',
  contactId: 'contact-1',
  conversationId: 'conv-1',
}

describe('handleGreetingMessage', () => {
  it('falls through (handled: false) for unrelated text', async () => {
    const db = makeFakeDb()
    const result = await handleGreetingMessage({
      db,
      ...baseArgs,
      contact: { opt_in_status: 'yes' },
      text: 'what is the price',
    })
    expect(result).toEqual({ handled: false })
  })

  it('sends nothing for an opted-out contact, even on a greeting trigger', async () => {
    const db = makeFakeDb()
    const sendText = vi.fn()
    const sendVideo = vi.fn()
    const result = await handleGreetingMessage({
      db,
      ...baseArgs,
      contact: { opt_in_status: 'no' },
      text: 'hi',
      sendText,
      sendVideo,
    })
    expect(result).toEqual({ handled: true, outcome: 'suppressed_opted_out' })
    expect(sendText).not.toHaveBeenCalled()
    expect(sendVideo).not.toHaveBeenCalled()
  })

  it('sends only the short repeat text within the 24h throttle window', async () => {
    const db = makeFakeDb()
    const sendText = vi.fn().mockResolvedValue({ whatsapp_message_id: 'm1' })
    const sendVideo = vi.fn()
    const now = new Date('2026-01-10T12:00:00Z')
    const lastDemoSentAt = new Date(now.getTime() - 60 * 60 * 1000).toISOString() // 1h ago

    const result = await handleGreetingMessage({
      db,
      ...baseArgs,
      contact: { opt_in_status: 'yes', last_demo_sent_at: lastDemoSentAt },
      text: 'hello',
      now,
      sendText,
      sendVideo,
    })

    expect(result).toEqual({ handled: true, outcome: 'throttled_repeat' })
    expect(sendText).toHaveBeenCalledTimes(1)
    expect(sendText).toHaveBeenCalledWith(expect.objectContaining({ text: REPEAT_GREETING_TEXT }))
    expect(sendVideo).not.toHaveBeenCalled()
  })

  it('suppressRepeatText skips the repeat text but still reports throttled_repeat — caller takes over', async () => {
    const db = makeFakeDb()
    const sendText = vi.fn().mockResolvedValue({ whatsapp_message_id: 'm1' })
    const sendVideo = vi.fn()
    const now = new Date('2026-01-10T12:00:00Z')
    const lastDemoSentAt = new Date(now.getTime() - 60 * 60 * 1000).toISOString() // 1h ago

    const result = await handleGreetingMessage({
      db,
      ...baseArgs,
      contact: { opt_in_status: 'yes', last_demo_sent_at: lastDemoSentAt },
      text: 'hello',
      now,
      sendText,
      sendVideo,
      suppressRepeatText: true,
    })

    expect(result).toEqual({ handled: true, outcome: 'throttled_repeat' })
    expect(sendText).not.toHaveBeenCalled()
    expect(sendVideo).not.toHaveBeenCalled()
  })

  it('sends welcome text + video and stamps last_demo_sent_at outside the throttle window', async () => {
    const db = makeFakeDb()
    const sendText = vi.fn().mockResolvedValue({ whatsapp_message_id: 'm1' })
    const sendVideo = vi.fn().mockResolvedValue({ whatsapp_message_id: 'm2' })
    const resolveVideo = vi.fn().mockResolvedValue({ id: 'cached-media-id' })
    const now = new Date('2026-01-10T12:00:00Z')

    const result = await handleGreetingMessage({
      db,
      ...baseArgs,
      contact: { opt_in_status: 'yes', name: 'Priya Kumar', last_demo_sent_at: null },
      text: 'hi',
      now,
      sendText,
      sendVideo,
      resolveVideo,
    })

    expect(result).toEqual({ handled: true, outcome: 'demo_sent' })
    expect(sendText).toHaveBeenCalledTimes(1)
    expect(sendVideo).toHaveBeenCalledWith(
      expect.objectContaining({ video: { id: 'cached-media-id' }, caption: DEMO_VIDEO_CAPTION }),
    )
    expect(db.calls['contacts.update']).toEqual([{ last_demo_sent_at: now.toISOString() }])
  })

  it('retries once by forcing a re-upload when the send fails with a cached media id', async () => {
    const db = makeFakeDb()
    const sendText = vi.fn().mockResolvedValue({ whatsapp_message_id: 'm1' })
    const sendVideo = vi
      .fn()
      .mockRejectedValueOnce(new Error('media id invalid'))
      .mockResolvedValueOnce({ whatsapp_message_id: 'm2' })
    const resolveVideo = vi
      .fn()
      .mockResolvedValueOnce({ id: 'stale-media-id' })
      .mockResolvedValueOnce({ id: 'fresh-media-id' })

    const result = await handleGreetingMessage({
      db,
      ...baseArgs,
      contact: { opt_in_status: 'yes' },
      text: 'hi',
      sendText,
      sendVideo,
      resolveVideo,
    })

    expect(result).toEqual({ handled: true, outcome: 'demo_sent' })
    expect(resolveVideo).toHaveBeenCalledTimes(2)
    expect(resolveVideo).toHaveBeenLastCalledWith(
      db,
      { userId: 'user-1', businessId: 'biz-1', phoneNumberId: 'pnid-1' },
      expect.objectContaining({ forceRefresh: true }),
    )
    expect(sendVideo).toHaveBeenCalledTimes(2)
    expect(sendVideo).toHaveBeenLastCalledWith(expect.objectContaining({ video: { id: 'fresh-media-id' } }))
  })

  it('degrades to demo_text_only when the video never sends', async () => {
    const db = makeFakeDb()
    const sendText = vi.fn().mockResolvedValue({ whatsapp_message_id: 'm1' })
    const sendVideo = vi.fn().mockRejectedValue(new Error('still failing'))
    const resolveVideo = vi.fn().mockResolvedValue({ link: 'https://example.com/demo.mp4' })

    const result = await handleGreetingMessage({
      db,
      ...baseArgs,
      contact: { opt_in_status: 'yes' },
      text: 'hi',
      sendText,
      sendVideo,
      resolveVideo,
    })

    expect(result).toEqual({ handled: true, outcome: 'demo_text_only' })
    expect(db.calls['contacts.update']).toBeUndefined()
  })

  it('tags the contact demo_interested and replies on a YES', async () => {
    const db = makeFakeDb()
    const sendText = vi.fn().mockResolvedValue({ whatsapp_message_id: 'm1' })

    const result = await handleGreetingMessage({
      db,
      ...baseArgs,
      contact: { opt_in_status: 'yes' },
      text: 'YES',
      sendText,
    })

    expect(result).toEqual({ handled: true, outcome: 'yes_tagged' })
    expect(db.calls['tags.insert']).toEqual([{ user_id: 'user-1', business_id: 'biz-1', name: 'demo_interested', color: '#10b981' }])
    expect(db.calls['contact_tags.upsert']).toEqual([{ contact_id: 'contact-1', tag_id: 'new-tag-id', business_id: 'biz-1' }])
    expect(sendText).toHaveBeenCalledWith(expect.objectContaining({ text: YES_REPLY_TEXT }))
  })

  it('reuses an existing demo_interested tag instead of creating a duplicate', async () => {
    const db = makeFakeDb({ tagRow: { id: 'existing-tag-id' } })
    const sendText = vi.fn().mockResolvedValue({ whatsapp_message_id: 'm1' })

    await handleGreetingMessage({ db, ...baseArgs, contact: { opt_in_status: 'yes' }, text: 'yes', sendText })

    expect(db.calls['tags.insert']).toBeUndefined()
    expect(db.calls['contact_tags.upsert']).toEqual([{ contact_id: 'contact-1', tag_id: 'existing-tag-id', business_id: 'biz-1' }])
  })
})

describe('resolveDemoVideoRef', () => {
  const now = new Date('2026-01-10T12:00:00Z')

  it('reuses a fresh cached media id without uploading', async () => {
    const db = makeFakeDb({ appMediaRow: { media_id: 'cached-id', uploaded_at: now.toISOString() } })
    const uploadFromDisk = vi.fn()

    const ref = await resolveDemoVideoRef(db, { userId: 'user-1', businessId: 'biz-1', phoneNumberId: 'pnid-1' }, { now, uploadFromDisk, publicLinkFallback: 'link' })

    expect(ref).toEqual({ id: 'cached-id' })
    expect(uploadFromDisk).not.toHaveBeenCalled()
  })

  it('re-uploads when the cached media is older than 25 days', async () => {
    const staleUploadedAt = new Date(now.getTime() - 26 * 24 * 60 * 60 * 1000).toISOString()
    const db = makeFakeDb({ appMediaRow: { media_id: 'old-id', uploaded_at: staleUploadedAt } })
    const uploadFromDisk = vi.fn().mockResolvedValue('new-id')

    const ref = await resolveDemoVideoRef(db, { userId: 'user-1', businessId: 'biz-1', phoneNumberId: 'pnid-1' }, { now, uploadFromDisk, publicLinkFallback: 'link' })

    expect(uploadFromDisk).toHaveBeenCalledTimes(1)
    expect(ref).toEqual({ id: 'new-id' })
    expect(db.calls['app_media.upsert']).toEqual([
      {
        user_id: 'user-1',
        business_id: 'biz-1',
        phone_number_id: 'pnid-1',
        key: 'demo_video',
        media_id: 'new-id',
        uploaded_at: now.toISOString(),
      },
    ])
  })

  it('falls back to the public link when the re-upload itself fails', async () => {
    const db = makeFakeDb({ appMediaRow: null })
    const uploadFromDisk = vi.fn().mockRejectedValue(new Error('disk file missing'))

    const ref = await resolveDemoVideoRef(db, { userId: 'user-1', businessId: 'biz-1', phoneNumberId: 'pnid-1' }, {
      now,
      uploadFromDisk,
      publicLinkFallback: 'https://example.com/public-assets/demo.mp4',
    })

    expect(ref).toEqual({ link: 'https://example.com/public-assets/demo.mp4' })
  })

  it('forceRefresh skips the cache even when it is fresh', async () => {
    const db = makeFakeDb({ appMediaRow: { media_id: 'cached-id', uploaded_at: now.toISOString() } })
    const uploadFromDisk = vi.fn().mockResolvedValue('forced-new-id')

    const ref = await resolveDemoVideoRef(db, { userId: 'user-1', businessId: 'biz-1', phoneNumberId: 'pnid-1' }, {
      now,
      uploadFromDisk,
      publicLinkFallback: 'link',
      forceRefresh: true,
    })

    expect(uploadFromDisk).toHaveBeenCalledTimes(1)
    expect(ref).toEqual({ id: 'forced-new-id' })
  })
})

describe('recordDemoProspect', () => {
  it('records consent with source=keyword (not qr) and tags demo_prospect, with no coupon side effect', async () => {
    const db = makeFakeDb()

    await recordDemoProspect(db, 'user-1', 'biz-1', 'contact-1', 'OFFERS #demo', 'wamid.1')

    expect(recordOptInMock).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ contactId: 'contact-1', source: 'keyword', rawMessageId: 'wamid.1' }),
    )
    expect(db.calls['tags.insert']).toEqual([{ user_id: 'user-1', business_id: 'biz-1', name: 'demo_prospect', color: '#10b981' }])
    expect(db.calls['contact_tags.upsert']).toEqual([{ contact_id: 'contact-1', tag_id: 'new-tag-id', business_id: 'biz-1' }])
  })

  it('still tags the contact even if consent recording fails', async () => {
    const db = makeFakeDb()
    recordOptInMock.mockRejectedValueOnce(new Error('db down'))

    await recordDemoProspect(db, 'user-1', 'biz-1', 'contact-1', 'OFFERS #demo')

    expect(db.calls['contact_tags.upsert']).toEqual([{ contact_id: 'contact-1', tag_id: 'new-tag-id', business_id: 'biz-1' }])
  })
})
