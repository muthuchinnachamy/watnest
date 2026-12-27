import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  handleAccountUpdate,
  handleSmbMessageEchoes,
  handleHistorySync,
  handleSmbAppStateSync,
  type RoutedAccount,
} from './coexistence-webhook'

const getMediaUrl = vi.fn()
vi.mock('./meta-api', async () => {
  const actual = await vi.importActual<typeof import('./meta-api')>('./meta-api')
  return { ...actual, getMediaUrl: (...args: unknown[]) => getMediaUrl(...args) }
})

/**
 * A minimal fake Supabase client covering exactly the call shapes
 * coexistence-webhook.ts makes: whatsapp_accounts.update().eq(),
 * contacts select/insert, conversations select/insert, and the
 * insert_synced_message RPC. Records every call for assertions.
 */
function fakeDb() {
  const calls: { table: string; op: string; args: unknown[] }[] = []
  const rpcCalls: unknown[] = []
  const existingContacts: Array<{ id: string; phone: string; name: string }> = []
  const existingConversations = new Map<string, { id: string }>()
  let nextId = 1

  const updateSpy = vi.fn((values: Record<string, unknown>) => {
    calls.push({ table: 'whatsapp_accounts', op: 'update', args: [values] })
    return { eq: vi.fn().mockResolvedValue({ error: null }) }
  })

  const from = vi.fn((table: string) => {
    if (table === 'whatsapp_accounts') {
      return { update: updateSpy }
    }
    if (table === 'contacts') {
      return {
        select: () => ({
          eq: async () => ({ data: existingContacts, error: null }),
        }),
        insert: (row: { phone: string; name: string }) => ({
          select: () => ({
            single: async () => {
              const created = { id: `contact-${nextId++}` }
              existingContacts.push({ ...created, phone: row.phone, name: row.name })
              calls.push({ table: 'contacts', op: 'insert', args: [row] })
              return { data: created, error: null }
            },
          }),
        }),
      }
    }
    if (table === 'conversations') {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => {
                const key = [...existingConversations.keys()][0]
                return { data: key ? existingConversations.get(key) : null, error: null }
              },
            }),
          }),
        }),
        insert: (row: { contact_id: string }) => ({
          select: () => ({
            single: async () => {
              const created = { id: `conv-${nextId++}` }
              existingConversations.set(row.contact_id, created)
              calls.push({ table: 'conversations', op: 'insert', args: [row] })
              return { data: created, error: null }
            },
          }),
        }),
      }
    }
    throw new Error(`fakeDb: unexpected table ${table}`)
  })

  const rpc = vi.fn(async (name: string, args: unknown) => {
    rpcCalls.push({ name, args })
    return { data: { id: 'msg-1' }, error: null }
  })

  return { from, rpc, calls, rpcCalls, updateSpy }
}

const ROUTED: RoutedAccount = { businessId: 'biz-A', userId: 'user-1', accessToken: 'token-1' }

describe('handleAccountUpdate', () => {
  it('PARTNER_REMOVED with waba_info routes by waba_id and sets link_status=disconnected', async () => {
    const db = fakeDb()
    await handleAccountUpdate(db as never, 'entry-id-1', {
      event: 'PARTNER_REMOVED',
      waba_info: { waba_id: 'waba-99' },
      disconnection_info: { reason: 'PRIMARY_INACTIVITY', initiated_by: 'SYSTEM' },
    })
    expect(db.updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ link_status: 'disconnected', disconnected_reason: 'PRIMARY_INACTIVITY' }),
    )
  })

  it('ACCOUNT_OFFBOARDED with no waba_info falls back to entry.id', async () => {
    const db = fakeDb()
    await handleAccountUpdate(db as never, 'entry-id-2', { event: 'ACCOUNT_OFFBOARDED' })
    expect(db.updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ link_status: 'disconnected', disconnected_reason: 'ACCOUNT_OFFBOARDED' }),
    )
  })

  it('ACCOUNT_RECONNECTED relinks and clears the reason', async () => {
    const db = fakeDb()
    await handleAccountUpdate(db as never, 'entry-id-3', { event: 'ACCOUNT_RECONNECTED' })
    expect(db.updateSpy).toHaveBeenCalledWith({ link_status: 'linked', disconnected_reason: null, disconnected_at: null })
  })

  it('ignores an unrelated account_update event (e.g. ACCOUNT_VIOLATION)', async () => {
    const db = fakeDb()
    await handleAccountUpdate(db as never, 'entry-id-4', { event: 'ACCOUNT_VIOLATION' })
    expect(db.updateSpy).not.toHaveBeenCalled()
  })
})

describe('handleSmbMessageEchoes', () => {
  beforeEach(() => getMediaUrl.mockReset())

  it('inserts a text echo as sender_type=agent, source=phone_app', async () => {
    const db = fakeDb()
    await handleSmbMessageEchoes(db as never, ROUTED, {
      message_echoes: [{ to: '+911234567890', id: 'wamid.ECHO1', timestamp: '1700000000', type: 'text', text: { body: 'hi there' } }],
    })
    expect(db.rpcCalls).toEqual([
      {
        name: 'insert_synced_message',
        args: expect.objectContaining({
          p_sender_type: 'agent',
          p_content_type: 'text',
          p_content_text: 'hi there',
          p_message_id: 'wamid.ECHO1',
          p_source: 'phone_app',
          p_business_id: 'biz-A',
        }),
      },
    ])
  })

  it('skips revoke/edit echoes without inserting a message', async () => {
    const db = fakeDb()
    await handleSmbMessageEchoes(db as never, ROUTED, {
      message_echoes: [{ id: 'wamid.R1', timestamp: '1700000000', type: 'revoke', revoke: { original_message_id: 'wamid.OLD' } }],
    })
    expect(db.rpcCalls).toEqual([])
  })

  it('skips an echo with no resolvable customer phone', async () => {
    const db = fakeDb()
    await handleSmbMessageEchoes(db as never, ROUTED, {
      message_echoes: [{ id: 'wamid.E2', timestamp: '1700000000', type: 'text', text: { body: 'hi' } }],
    })
    expect(db.rpcCalls).toEqual([])
  })
})

describe('handleHistorySync', () => {
  it('inserts a customer-sent and a business-sent message with mapped status', async () => {
    const db = fakeDb()
    await handleHistorySync(db as never, 'pnid-1', ROUTED, {
      history: [
        {
          metadata: { phase: 1, chunk_order: 0, progress: 50 },
          threads: [
            {
              id: '+911234567890',
              messages: [
                { id: 'wamid.H1', from_user_id: 'bsuid-1', timestamp: '1700000000', type: 'text', text: { body: 'customer msg' }, history_context: { status: 'READ' } },
                { id: 'wamid.H2', timestamp: '1700000100', type: 'text', text: { body: 'agent reply' }, history_context: { status: 'DELIVERED' } },
              ],
            },
          ],
        },
      ],
    })
    expect(db.rpcCalls).toHaveLength(2)
    expect(db.rpcCalls[0]).toMatchObject({ args: expect.objectContaining({ p_sender_type: 'customer', p_status: 'read' }) })
    expect(db.rpcCalls[1]).toMatchObject({ args: expect.objectContaining({ p_sender_type: 'agent', p_status: 'delivered' }) })
    // phase 1 / progress 50 is not the final chunk -> in_progress, not done
    expect(db.updateSpy).toHaveBeenCalledWith({ history_sync_status: 'in_progress' })
  })

  it('marks history_sync_status=done on the final phase=2/progress=100 chunk', async () => {
    const db = fakeDb()
    await handleHistorySync(db as never, 'pnid-1', ROUTED, {
      history: [{ metadata: { phase: 2, chunk_order: 5, progress: 100 }, threads: [] }],
    })
    expect(db.updateSpy).toHaveBeenCalledWith({ history_sync_status: 'done' })
  })

  it('marks history_sync_status=error on a declined sync', async () => {
    const db = fakeDb()
    await handleHistorySync(db as never, 'pnid-1', ROUTED, {
      history: [{ errors: [{ code: 2593109, message: 'User declined history sharing' }] }],
    })
    expect(db.updateSpy).toHaveBeenCalledWith({ history_sync_status: 'error' })
    expect(db.rpcCalls).toEqual([])
  })
})

describe('handleSmbAppStateSync', () => {
  it('adds a contact on action=add and sets contacts_sync_status=done', async () => {
    const db = fakeDb()
    await handleSmbAppStateSync(db as never, 'pnid-1', ROUTED, {
      state_sync: [{ type: 'contact', action: 'add', contact: { full_name: 'Priya', phone_number: '+911234567890' } }],
    })
    expect(db.calls.some((c) => c.table === 'contacts' && c.op === 'insert')).toBe(true)
    expect(db.updateSpy).toHaveBeenCalledWith({ contacts_sync_status: 'done' })
  })

  it('does not delete anything on action=remove (no-op by design)', async () => {
    const db = fakeDb()
    await handleSmbAppStateSync(db as never, 'pnid-1', ROUTED, {
      state_sync: [{ type: 'contact', action: 'remove', contact: { full_name: 'Priya', phone_number: '+911234567890' } }],
    })
    expect(db.calls.some((c) => c.table === 'contacts')).toBe(false)
    expect(db.updateSpy).toHaveBeenCalledWith({ contacts_sync_status: 'done' })
  })
})
