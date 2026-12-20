import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const startCatalogFlow = vi.hoisted(() => vi.fn().mockResolvedValue({ handled: true }))
vi.mock('@/lib/catalog/catalog-webhook', () => ({ startCatalogFlow }))

const engineSendText = vi.hoisted(() => vi.fn().mockResolvedValue({ whatsapp_message_id: 'm1' }))
const engineSendInteractiveButtons = vi.hoisted(() => vi.fn().mockResolvedValue({ whatsapp_message_id: 'm1' }))
const engineSendInteractiveList = vi.hoisted(() => vi.fn().mockResolvedValue({ whatsapp_message_id: 'm1' }))
vi.mock('@/lib/automations/meta-send', () => ({ engineSendText, engineSendInteractiveButtons, engineSendInteractiveList }))

const {
  recordLeadContact,
  enterProspectFlow,
  restartProspectFlow,
  restartIfReturningDemoKeyword,
  handleProspectReply,
  handleProspectFreeText,
  isAwaitingFirstCatalogAction,
  recordFirstCatalogActionForLead,
} = await import('./lead-capture-webhook')

/** Minimal fake over `leads` (one row, keyed by contact_id) and
 *  `contacts` (one row's `language` field) — enough to exercise this
 *  module's insert/select/update calls without a real Supabase client. */
function makeFakeDb(initialLead: Record<string, unknown> | null = null, initialContactLanguage: string | null = null) {
  let lead: Record<string, unknown> | null = initialLead ? { id: 'lead-1', ...initialLead } : null
  let contactLanguage = initialContactLanguage

  // Single in-memory row per test, filter-blind — good enough at this
  // module's own level (the real query's exact column filters aren't
  // what's under test here).
  const from = (table: string) => {
    if (table === 'leads') {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: lead, error: null }) }),
            maybeSingle: async () => ({ data: lead, error: null }),
          }),
        }),
        insert: (payload: Record<string, unknown>) => ({
          select: () => ({
            single: async () => {
              lead = { id: 'lead-1', stage: 'new', ...payload }
              return { data: { id: 'lead-1' }, error: null }
            },
          }),
        }),
        update: (payload: Record<string, unknown>) => {
          const apply = async () => {
            if (lead) lead = { ...lead, ...payload }
            return { data: null, error: null }
          }
          return { eq: () => ({ eq: apply, then: (resolve: (v: unknown) => void) => apply().then(resolve) }) }
        },
      }
    }
    if (table === 'contacts') {
      return {
        update: (payload: Record<string, unknown>) => ({
          eq: async () => {
            if ('language' in payload) contactLanguage = payload.language as string | null
            return { data: null, error: null }
          },
        }),
      }
    }
    throw new Error(`fake db: unexpected table "${table}"`)
  }

  return {
    db: { from } as unknown as SupabaseClient,
    getLead: () => lead,
    getContactLanguage: () => contactLanguage,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

const baseArgs = { userId: 'user-1', businessId: 'biz-demo', contactId: 'contact-1', conversationId: 'conv-1' }
function contact(language: 'en' | 'ta' | null = null) {
  return { opt_in_status: 'yes' as const, language, bot_paused_until: null }
}

describe('recordLeadContact', () => {
  it('creates a new lead at capture_step=awaiting_language', async () => {
    const { db, getLead } = makeFakeDb(null)
    await recordLeadContact({ db, ...baseArgs, name: 'Priya', phone: '+9199', sourceTag: 'expo' })
    expect(getLead()?.capture_step).toBe('awaiting_language')
    expect(getLead()?.source_tag).toBe('expo')
    expect(getLead()?.stage).toBe('demo_done')
  })

  it('backfills name on an existing lead that has none yet, without touching capture_step', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_role', name: null })
    await recordLeadContact({ db, ...baseArgs, name: 'New', phone: '+9199', sourceTag: null })
    expect(getLead()?.name).toBe('New')
    expect(getLead()?.capture_step).toBe('awaiting_role')
  })

  it('never overwrites a name already confirmed/changed via the mandatory-details block', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_demo_or_talk', name: 'Confirmed Name' })
    await recordLeadContact({ db, ...baseArgs, name: 'WhatsApp Profile Name', phone: '+9199', sourceTag: null })
    expect(getLead()?.name).toBe('Confirmed Name')
    expect(getLead()?.phone).toBe('+9199')
  })
})

describe('enterProspectFlow — resumes whatever the current step is', () => {
  it('sends Step 2 language buttons when awaiting_language', async () => {
    const { db } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_language' })
    const result = await enterProspectFlow({ db, ...baseArgs, contact: contact() })
    expect(result.handled).toBe(true)
    expect(engineSendInteractiveButtons).toHaveBeenCalledTimes(1)
  })

  it('sends Step 4 role buttons when awaiting_role', async () => {
    const { db } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_role' })
    await enterProspectFlow({ db, ...baseArgs, contact: contact('en') })
    expect(engineSendInteractiveButtons).toHaveBeenCalledWith(expect.objectContaining({ bodyText: expect.stringMatching(/Are you a/i) }))
  })

  it('sends Step 5 list when awaiting_business_type, using the stored role', async () => {
    const { db } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_business_type', role: 'individual' })
    await enterProspectFlow({ db, ...baseArgs, contact: contact('en') })
    expect(engineSendInteractiveList).toHaveBeenCalledTimes(1)
    expect(engineSendInteractiveList.mock.calls[0][0].sections[0].rows).toHaveLength(3)
  })

  it('sends the name-confirm buttons (with the stored name) when awaiting_name_confirm', async () => {
    const { db } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_name_confirm', name: 'Priya' })
    await enterProspectFlow({ db, ...baseArgs, contact: contact('en') })
    expect(engineSendInteractiveButtons).toHaveBeenCalledWith(expect.objectContaining({ bodyText: expect.stringContaining('Priya') }))
  })

  it('resends the name/business-name/area free-text prompts', async () => {
    for (const step of ['awaiting_name_other', 'awaiting_business_name', 'awaiting_area']) {
      const { db } = makeFakeDb({ contact_id: 'contact-1', capture_step: step })
      const result = await enterProspectFlow({ db, ...baseArgs, contact: contact('en') })
      expect(result.handled).toBe(true)
    }
    expect(engineSendText).toHaveBeenCalledTimes(3)
  })

  it('delegates to the catalog once in_catalog', async () => {
    const { db } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'in_catalog' })
    const result = await enterProspectFlow({ db, ...baseArgs, contact: contact('en') })
    expect(startCatalogFlow).toHaveBeenCalledTimes(1)
    expect(result.handled).toBe(true)
  })

  it('sends the return prompt (not the catalog) when done, naming the business on file', async () => {
    const { db, getLead } = makeFakeDb({
      contact_id: 'contact-1',
      capture_step: 'done',
      name: 'Priya',
      business_name: "Priya's Boutique",
    })
    const result = await enterProspectFlow({ db, ...baseArgs, contact: contact('en') })
    expect(result.handled).toBe(true)
    expect(startCatalogFlow).not.toHaveBeenCalled()
    expect(getLead()?.capture_step).toBe('awaiting_return_choice')
    expect(engineSendInteractiveButtons).toHaveBeenCalledWith(
      expect.objectContaining({ bodyText: expect.stringContaining("Priya's Boutique") }),
    )
  })

  it('re-sends the same return prompt on a repeat "hi" while awaiting_return_choice', async () => {
    const { db } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_return_choice', name: 'Priya' })
    const result = await enterProspectFlow({ db, ...baseArgs, contact: contact('en') })
    expect(result.handled).toBe(true)
    expect(engineSendInteractiveButtons).toHaveBeenCalledWith(expect.objectContaining({ bodyText: expect.stringContaining('Priya') }))
  })

  it('is a no-op when the contact has no lead at all', async () => {
    const { db } = makeFakeDb(null)
    const result = await enterProspectFlow({ db, ...baseArgs, contact: contact() })
    expect(result.handled).toBe(false)
  })
})

describe('handleProspectReply', () => {
  it('LANG: stores the language, sends the intro line, then Step 4 role buttons (text + ONE interactive, never two)', async () => {
    const { db, getContactLanguage, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_language' })
    const result = await handleProspectReply({ db, ...baseArgs, contact: contact(), replyId: 'PF:LANG:ta' })
    expect(result.handled).toBe(true)
    expect(getContactLanguage()).toBe('ta')
    expect(getLead()?.capture_step).toBe('awaiting_role')
    expect(engineSendText).toHaveBeenCalledTimes(1)
    expect(engineSendInteractiveButtons).toHaveBeenCalledTimes(1)
    expect(engineSendInteractiveList).not.toHaveBeenCalled()
  })

  it('ROLE:owner -> Step 5 owner list (5 rows)', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_role' })
    await handleProspectReply({ db, ...baseArgs, contact: contact('en'), replyId: 'PF:ROLE:owner' })
    expect(getLead()?.role).toBe('owner')
    expect(getLead()?.capture_step).toBe('awaiting_business_type')
    expect(engineSendInteractiveList.mock.calls[0][0].sections[0].rows).toHaveLength(5)
  })

  it('ROLE:individual -> Step 5 individual list (3 rows)', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_role' })
    await handleProspectReply({ db, ...baseArgs, contact: contact('en'), replyId: 'PF:ROLE:individual' })
    expect(getLead()?.role).toBe('individual')
    expect(engineSendInteractiveList.mock.calls[0][0].sections[0].rows).toHaveLength(3)
  })

  it('ROLE:other skips the list and asks free text directly', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_role' })
    await handleProspectReply({ db, ...baseArgs, contact: contact('en'), replyId: 'PF:ROLE:other' })
    expect(getLead()?.role).toBe('other')
    expect(getLead()?.capture_step).toBe('awaiting_business_type_other')
    expect(engineSendText).toHaveBeenCalledTimes(1)
    expect(engineSendInteractiveList).not.toHaveBeenCalled()
    expect(engineSendInteractiveButtons).not.toHaveBeenCalled()
  })

  it('BTYPE:other (picked off the list) also falls back to free text', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_business_type', role: 'owner' })
    await handleProspectReply({ db, ...baseArgs, contact: contact('en'), replyId: 'PF:BTYPE:other' })
    expect(getLead()?.business_type).toBe('other')
    expect(getLead()?.capture_step).toBe('awaiting_business_type_other')
  })

  it('BTYPE:dress with a WhatsApp profile name on file -> name-confirm buttons', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_business_type', role: 'owner', name: 'Priya' })
    await handleProspectReply({ db, ...baseArgs, contact: contact('en'), replyId: 'PF:BTYPE:dress' })
    expect(getLead()?.business_type).toBe('dress')
    expect(getLead()?.capture_step).toBe('awaiting_name_confirm')
    expect(engineSendInteractiveButtons).toHaveBeenCalledWith(expect.objectContaining({ bodyText: expect.stringContaining('Priya') }))
  })

  it('BTYPE:dress with no profile name on file -> asks for the name as free text', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_business_type', role: 'owner', name: null })
    await handleProspectReply({ db, ...baseArgs, contact: contact('en'), replyId: 'PF:BTYPE:dress' })
    expect(getLead()?.capture_step).toBe('awaiting_name_other')
    expect(engineSendText).toHaveBeenCalledTimes(1)
    expect(engineSendInteractiveButtons).not.toHaveBeenCalled()
  })

  it('NAME:yes (owner) -> asks for the shop/business name', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_name_confirm', role: 'owner', name: 'Priya' })
    const result = await handleProspectReply({ db, ...baseArgs, contact: contact('en'), replyId: 'PF:NAME:yes' })
    expect(result.handled).toBe(true)
    expect(getLead()?.capture_step).toBe('awaiting_business_name')
    expect(engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/shop or business/i) }))
  })

  it('NAME:yes (individual) -> skips straight to area, no business-name question', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_name_confirm', role: 'individual', name: 'Priya' })
    await handleProspectReply({ db, ...baseArgs, contact: contact('en'), replyId: 'PF:NAME:yes' })
    expect(getLead()?.capture_step).toBe('awaiting_area')
    expect(engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/area or city/i) }))
  })

  it('NAME:change -> asks for the name as free text instead of accepting the WhatsApp profile name', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_name_confirm', role: 'owner', name: 'Priya' })
    const result = await handleProspectReply({ db, ...baseArgs, contact: contact('en'), replyId: 'PF:NAME:change' })
    expect(result.handled).toBe(true)
    expect(getLead()?.capture_step).toBe('awaiting_name_other')
    expect(engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/what should we call you/i) }))
  })

  it('STEP6:demo -> intro line then starts the catalog', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_demo_or_talk' })
    await handleProspectReply({ db, ...baseArgs, contact: contact('en'), replyId: 'PF:STEP6:demo' })
    expect(getLead()?.capture_step).toBe('in_catalog')
    expect(getLead()?.outcome).toBe('see_demo')
    expect(engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/customer now/i) }))
    expect(startCatalogFlow).toHaveBeenCalledTimes(1)
  })

  it('STEP6:talk -> terminal, no catalog', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_demo_or_talk' })
    await handleProspectReply({ db, ...baseArgs, contact: contact('en'), replyId: 'PF:STEP6:talk' })
    expect(getLead()?.capture_step).toBe('done')
    expect(getLead()?.outcome).toBe('talk_to_us')
    expect(startCatalogFlow).not.toHaveBeenCalled()
  })

  it('STEP8:book / pricing / talk each set outcome and capture_step=done', async () => {
    for (const [replyId, outcome] of [
      ['PF:STEP8:book', 'book_call'],
      ['PF:STEP8:pricing', 'pricing'],
      ['PF:STEP8:talk', 'talk_to_us'],
    ] as const) {
      const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_post_catalog_choice' })
      await handleProspectReply({ db, ...baseArgs, contact: contact('en'), replyId })
      expect(getLead()?.outcome).toBe(outcome)
      expect(getLead()?.capture_step).toBe('done')
    }
  })

  it('a reply id for a step the lead is not currently at is ignored', async () => {
    const { db } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_role' })
    const result = await handleProspectReply({ db, ...baseArgs, contact: contact('en'), replyId: 'PF:STEP6:demo' })
    expect(result.handled).toBe(false)
  })

  it('an opted-out contact gets nothing', async () => {
    const { db } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_language' })
    const result = await handleProspectReply({
      db,
      ...baseArgs,
      contact: { opt_in_status: 'no', language: null, bot_paused_until: null },
      replyId: 'PF:LANG:en',
    })
    expect(result.handled).toBe(false)
    expect(engineSendInteractiveButtons).not.toHaveBeenCalled()
  })

  it('ignores ids that are not ours', async () => {
    const { db } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_language' })
    const result = await handleProspectReply({ db, ...baseArgs, contact: contact(), replyId: 'CAT:MENU' })
    expect(result.handled).toBe(false)
  })

  it('RETURN:demo restarts the whole guided flow from Step 2', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_return_choice', outcome: 'talk_to_us' })
    const result = await handleProspectReply({ db, ...baseArgs, contact: contact('en'), replyId: 'PF:RETURN:demo' })
    expect(result.handled).toBe(true)
    expect(getLead()?.capture_step).toBe('awaiting_language')
    expect(engineSendInteractiveButtons).toHaveBeenCalledTimes(1)
  })

  it('RETURN:talk closes back out, no catalog', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_return_choice' })
    const result = await handleProspectReply({ db, ...baseArgs, contact: contact('en'), replyId: 'PF:RETURN:talk' })
    expect(result.handled).toBe(true)
    expect(getLead()?.capture_step).toBe('done')
    expect(getLead()?.outcome).toBe('talk_to_us')
    expect(startCatalogFlow).not.toHaveBeenCalled()
  })

  it('RETURN tap is ignored when the lead is not at awaiting_return_choice', async () => {
    const { db } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'done' })
    const result = await handleProspectReply({ db, ...baseArgs, contact: contact('en'), replyId: 'PF:RETURN:demo' })
    expect(result.handled).toBe(false)
  })
})

describe('restartIfReturningDemoKeyword ("Demo" typed by a returning lead)', () => {
  it('restarts the flow when the lead is done', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'done' })
    const result = await restartIfReturningDemoKeyword({ db, ...baseArgs, contact: contact('en') })
    expect(result.handled).toBe(true)
    expect(getLead()?.capture_step).toBe('awaiting_language')
  })

  it('restarts the flow when the lead is sitting at the return prompt', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_return_choice' })
    const result = await restartIfReturningDemoKeyword({ db, ...baseArgs, contact: contact('en') })
    expect(result.handled).toBe(true)
    expect(getLead()?.capture_step).toBe('awaiting_language')
  })

  it('is a no-op for a lead still mid-flow — "demo" typed as a free-text answer must not clobber it', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_business_name', role: 'owner' })
    const result = await restartIfReturningDemoKeyword({ db, ...baseArgs, contact: contact('en') })
    expect(result.handled).toBe(false)
    expect(getLead()?.capture_step).toBe('awaiting_business_name')
  })

  it('is a no-op when there is no lead at all', async () => {
    const { db } = makeFakeDb(null)
    const result = await restartIfReturningDemoKeyword({ db, ...baseArgs, contact: contact() })
    expect(result.handled).toBe(false)
  })
})

describe('handleProspectFreeText (the "Other" answer)', () => {
  it('records the free text and moves into the mandatory-details block (name-confirm)', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_business_type_other', name: 'Priya' })
    const result = await handleProspectFreeText({ db, ...baseArgs, contact: contact('en'), text: '  Wedding photography  ' })
    expect(result.handled).toBe(true)
    expect(getLead()?.business_type_other).toBe('Wedding photography')
    expect(getLead()?.business_type).toBe('other')
    expect(getLead()?.capture_step).toBe('awaiting_name_confirm')
    expect(engineSendInteractiveButtons).toHaveBeenCalledTimes(1)
  })

  it('a blank answer is re-asked once instead of being saved', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_business_type_other', reask_count: 0 })
    const result = await handleProspectFreeText({ db, ...baseArgs, contact: contact('en'), text: '   ' })
    expect(result.handled).toBe(true)
    expect(getLead()?.capture_step).toBe('awaiting_business_type_other')
    expect(getLead()?.reask_count).toBe(1)
  })

  it('a second blank answer hands off to the team and closes the conversation out', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_business_type_other', reask_count: 1 })
    const result = await handleProspectFreeText({ db, ...baseArgs, contact: contact('en'), text: '   ' })
    expect(result.handled).toBe(true)
    expect(getLead()?.capture_step).toBe('done')
    expect(getLead()?.outcome).toBe('off_script')
    expect(engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/sorry/i) }))
  })

  it('is a no-op for a step this function does not own (the catalog handles its own free text)', async () => {
    const { db } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'in_catalog' })
    const result = await handleProspectFreeText({ db, ...baseArgs, contact: contact('en'), text: 'something' })
    expect(result.handled).toBe(false)
  })
})

describe('handleProspectFreeText — off-script fallback at a button-only step', () => {
  it('a reply that matches no button re-asks the same step once (reusing enterProspectFlow)', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_role', reask_count: 0 })
    const result = await handleProspectFreeText({ db, ...baseArgs, contact: contact('en'), text: 'ok sure' })
    expect(result.handled).toBe(true)
    expect(getLead()?.capture_step).toBe('awaiting_role')
    expect(getLead()?.reask_count).toBe(1)
    expect(engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/sorry/i) }))
    expect(engineSendInteractiveButtons).toHaveBeenCalledWith(expect.objectContaining({ bodyText: expect.stringMatching(/Are you a/i) }))
  })

  it('a second off-script reply hands off to the team and closes the conversation out', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_role', reask_count: 1 })
    const result = await handleProspectFreeText({ db, ...baseArgs, contact: contact('en'), text: 'ok sure' })
    expect(result.handled).toBe(true)
    expect(getLead()?.capture_step).toBe('done')
    expect(getLead()?.outcome).toBe('off_script')
    expect(engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/sorry/i) }))
  })

  it('a greeting word ("hi") is NOT treated as off-script — falls through so the caller can resume the step', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_role', reask_count: 0 })
    const result = await handleProspectFreeText({ db, ...baseArgs, contact: contact('en'), text: 'hi' })
    expect(result.handled).toBe(false)
    expect(getLead()?.reask_count).toBe(0)
  })

  it('"menu" is NOT treated as off-script — falls through so MENU can jump to the catalog', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_role', reask_count: 0 })
    const result = await handleProspectFreeText({ db, ...baseArgs, contact: contact('en'), text: 'menu' })
    expect(result.handled).toBe(false)
    expect(getLead()?.reask_count).toBe(0)
  })
})

describe('handleProspectFreeText — mandatory details (migration 041)', () => {
  it('awaiting_name_other: saves the typed name, owner -> asks for business name', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_name_other', role: 'owner', reask_count: 0 })
    const result = await handleProspectFreeText({ db, ...baseArgs, contact: contact('en'), text: 'Priya' })
    expect(result.handled).toBe(true)
    expect(getLead()?.name).toBe('Priya')
    expect(getLead()?.capture_step).toBe('awaiting_business_name')
  })

  it('awaiting_name_other: saves the typed name, individual -> skips straight to area', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_name_other', role: 'individual', reask_count: 0 })
    await handleProspectFreeText({ db, ...baseArgs, contact: contact('en'), text: 'Priya' })
    expect(getLead()?.capture_step).toBe('awaiting_area')
  })

  it('awaiting_name_other: an unrelated reply ("menu") is re-asked once politely, without saving it as the name', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_name_other', role: 'owner', reask_count: 0 })
    const result = await handleProspectFreeText({ db, ...baseArgs, contact: contact('en'), text: 'menu' })
    expect(result.handled).toBe(true)
    expect(getLead()?.capture_step).toBe('awaiting_name_other')
    expect(getLead()?.reask_count).toBe(1)
    expect(getLead()?.name).not.toBe('menu')
    expect(engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/sorry/i) }))
  })

  it('awaiting_name_other: a second unrelated-looking reply hands off to the team and closes out, instead of being saved as the name', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_name_other', role: 'owner', reask_count: 1 })
    const result = await handleProspectFreeText({ db, ...baseArgs, contact: contact('en'), text: 'menu' })
    expect(result.handled).toBe(true)
    expect(getLead()?.capture_step).toBe('done')
    expect(getLead()?.outcome).toBe('off_script')
    expect(getLead()?.name).not.toBe('menu')
  })

  it('awaiting_business_name: saves the shop name and moves to area', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_business_name', role: 'owner', reask_count: 0 })
    const result = await handleProspectFreeText({ db, ...baseArgs, contact: contact('en'), text: "Priya's Boutique" })
    expect(result.handled).toBe(true)
    expect(getLead()?.business_name).toBe("Priya's Boutique")
    expect(getLead()?.capture_step).toBe('awaiting_area')
  })

  it('awaiting_business_name: a blank reply is re-asked once', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_business_name', role: 'owner', reask_count: 0 })
    const result = await handleProspectFreeText({ db, ...baseArgs, contact: contact('en'), text: '   ' })
    expect(result.handled).toBe(true)
    expect(getLead()?.capture_step).toBe('awaiting_business_name')
    expect(getLead()?.reask_count).toBe(1)
  })

  it('awaiting_area: saves area and moves to Step 6 (demo-or-talk)', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_area', role: 'individual', reask_count: 0 })
    const result = await handleProspectFreeText({ db, ...baseArgs, contact: contact('en'), text: 'Coimbatore' })
    expect(result.handled).toBe(true)
    expect(getLead()?.area).toBe('Coimbatore')
    expect(getLead()?.capture_step).toBe('awaiting_demo_or_talk')
    expect(engineSendInteractiveButtons).toHaveBeenCalledTimes(1)
  })

  it('awaiting_area: an unrelated reply is re-asked once, in Tamil when that is the contact\'s language', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_area', role: 'individual', reask_count: 0 })
    const result = await handleProspectFreeText({ db, ...baseArgs, contact: contact('ta'), text: 'மெனு' })
    expect(result.handled).toBe(true)
    expect(getLead()?.capture_step).toBe('awaiting_area')
    expect(getLead()?.reask_count).toBe(1)
    expect(engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/மன்னிக்கவும்/) }))
  })
})

describe('isAwaitingFirstCatalogAction / recordFirstCatalogActionForLead (Step 8 trigger)', () => {
  it('is true only at in_catalog, and sends Step 8 buttons once triggered', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'in_catalog' })
    expect(await isAwaitingFirstCatalogAction(db, 'biz-demo', 'contact-1')).toBe(true)

    await recordFirstCatalogActionForLead({ db, ...baseArgs, contact: contact('en'), action: 'interested' })
    expect(getLead()?.capture_step).toBe('awaiting_post_catalog_choice')
    expect(engineSendInteractiveButtons).toHaveBeenCalledTimes(1)
  })

  it('is a no-op once past in_catalog (not the first action)', async () => {
    const { db, getLead } = makeFakeDb({ contact_id: 'contact-1', capture_step: 'awaiting_post_catalog_choice' })
    expect(await isAwaitingFirstCatalogAction(db, 'biz-demo', 'contact-1')).toBe(false)

    await recordFirstCatalogActionForLead({ db, ...baseArgs, contact: contact('en'), action: 'interested' })
    expect(getLead()?.capture_step).toBe('awaiting_post_catalog_choice') // unchanged
  })
})

describe('restartProspectFlow ("START")', () => {
  it('clears contact.language and the lead funnel fields, then resends Step 2', async () => {
    const { db, getLead, getContactLanguage } = makeFakeDb(
      {
        contact_id: 'contact-1',
        capture_step: 'done',
        role: 'owner',
        business_type: 'dress',
        business_name: "Priya's Boutique",
        area: 'Coimbatore',
        outcome: 'see_demo',
        reask_count: 1,
      },
      'ta',
    )
    const result = await restartProspectFlow({ db, ...baseArgs, contact: contact('ta') })
    expect(result.handled).toBe(true)
    expect(getContactLanguage()).toBeNull()
    expect(getLead()?.capture_step).toBe('awaiting_language')
    expect(getLead()?.role).toBeNull()
    expect(getLead()?.business_type).toBeNull()
    expect(getLead()?.business_name).toBeNull()
    expect(getLead()?.area).toBeNull()
    expect(getLead()?.outcome).toBeNull()
    expect(getLead()?.reask_count).toBe(0)
    expect(engineSendInteractiveButtons).toHaveBeenCalledTimes(1)
  })

  it('is a no-op when there is no lead at all', async () => {
    const { db } = makeFakeDb(null)
    const result = await restartProspectFlow({ db, ...baseArgs, contact: contact() })
    expect(result.handled).toBe(false)
  })
})
