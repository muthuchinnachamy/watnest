import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  upsertLeadAndAskBusinessType,
  handleLeadTypeReply,
  handleLeadAreaReply,
} from './lead-capture-webhook'

// Minimal chainable + awaitable fake over a single `leads` row, keyed
// by contact_id — enough to exercise upsert/select/update without a
// real Supabase client. `.eq()` returns a thenable that's also
// chainable, same as the real query builder, so both
// `.update(x).eq('id', y)` and `.update(x).eq('id', y).eq('stage', z)`
// work. Anything else throws so an unexpected call fails loudly.
function makeFakeDb(initialLead: Record<string, unknown> | null = null) {
  let lead: Record<string, unknown> | null = initialLead ? { id: 'lead-1', stage: 'new', ...initialLead } : null
  const updates: Record<string, unknown>[] = []

  function eqChain(filters: [string, unknown][], onResolve: (matches: boolean) => void) {
    const matches = filters.every(([c, v]) => lead && lead[c] === v)
    return {
      eq: (col: string, val: unknown) => eqChain([...filters, [col, val]], onResolve),
      then: (resolve: (v: { data: null; error: null }) => void) => {
        onResolve(matches)
        resolve({ data: null, error: null })
      },
    }
  }

  const from = (table: string) => {
    if (table !== 'leads') throw new Error(`fake db: unexpected table "${table}"`)
    return {
      upsert: (payload: Record<string, unknown>) => ({
        select: () => ({
          single: async () => {
            lead = { id: 'lead-1', stage: 'new', ...lead, ...payload }
            return { data: { id: 'lead-1' }, error: null }
          },
        }),
      }),
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: lead, error: null }),
          }),
          maybeSingle: async () => ({ data: lead, error: null }),
        }),
      }),
      update: (payload: Record<string, unknown>) =>
        eqChain([], (matches) => {
          if (matches) {
            updates.push(payload)
            lead = { ...lead, ...payload }
          }
        }),
    }
  }

  return {
    db: { from } as unknown as SupabaseClient,
    getLead: () => lead,
    updates,
  }
}

const baseArgs = {
  userId: 'user-1',
  businessId: 'biz-demo',
  contactId: 'contact-1',
  conversationId: 'conv-1',
}

describe('upsertLeadAndAskBusinessType', () => {
  it('creates the lead and sends the business-type question', async () => {
    const { db } = makeFakeDb()
    const sendInteractiveList = vi.fn().mockResolvedValue({ whatsapp_message_id: 'wm-1' })
    await upsertLeadAndAskBusinessType(
      { db, ...baseArgs, name: 'Priya', phone: '+919900000000', sourceTag: 'expo' },
      { sendInteractiveList },
    )
    expect(sendInteractiveList).toHaveBeenCalledTimes(1)
    const call = sendInteractiveList.mock.calls[0][0]
    expect(call.contactId).toBe('contact-1')
    expect(call.sections[0].rows.length).toBe(5)
  })
})

describe('handleLeadTypeReply', () => {
  it('returns handled:false for a reply id that is not a lead-type row', async () => {
    const { db } = makeFakeDb()
    const result = await handleLeadTypeReply({ db, ...baseArgs, interactiveReplyId: 'some_other_id' })
    expect(result.handled).toBe(false)
  })

  it('returns handled:false when there is no lead awaiting a business type', async () => {
    const { db } = makeFakeDb(null)
    const result = await handleLeadTypeReply({ db, ...baseArgs, interactiveReplyId: 'lead_type_dress' })
    expect(result.handled).toBe(false)
  })

  it('records the business type and asks the area question', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_business_type' })
    const sendText = vi.fn().mockResolvedValue({ whatsapp_message_id: 'wm-2' })
    const result = await handleLeadTypeReply(
      { db, ...baseArgs, interactiveReplyId: 'lead_type_grocery' },
      { sendText },
    )
    expect(result.handled).toBe(true)
    expect(getLead()?.business_type).toBe('grocery')
    expect(getLead()?.capture_step).toBe('awaiting_area')
    expect(sendText).toHaveBeenCalledTimes(1)
    expect(sendText.mock.calls[0][0].text).toMatch(/area/i)
  })

  it('does not re-trigger once the lead has already moved past this step', async () => {
    const { db } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_area' })
    const result = await handleLeadTypeReply({ db, ...baseArgs, interactiveReplyId: 'lead_type_dress' })
    expect(result.handled).toBe(false)
  })
})

describe('handleLeadAreaReply', () => {
  it('returns handled:false when no lead is awaiting an area', async () => {
    const { db } = makeFakeDb(null)
    const result = await handleLeadAreaReply({ db, ...baseArgs, text: 'Chennai' })
    expect(result.handled).toBe(false)
  })

  it('returns handled:false for an unrelated message once capture is done', async () => {
    const { db } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'done' })
    const result = await handleLeadAreaReply({ db, ...baseArgs, text: 'thanks' })
    expect(result.handled).toBe(false)
  })

  it('records the area and sends the captured-lead reply', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_area' })
    const sendText = vi.fn().mockResolvedValue({ whatsapp_message_id: 'wm-3' })
    const result = await handleLeadAreaReply({ db, ...baseArgs, text: '  Chennai  ' }, { sendText })
    expect(result.handled).toBe(true)
    expect(getLead()?.area).toBe('Chennai')
    expect(getLead()?.capture_step).toBe('done')
    expect(sendText).toHaveBeenCalledTimes(1)
  })

  it('ignores a blank area answer', async () => {
    const { db } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_area' })
    const result = await handleLeadAreaReply({ db, ...baseArgs, text: '   ' })
    expect(result.handled).toBe(false)
  })
})
