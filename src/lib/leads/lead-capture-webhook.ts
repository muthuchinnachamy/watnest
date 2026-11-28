import type { SupabaseClient } from '@supabase/supabase-js'
import { engineSendText, engineSendInteractiveList } from '@/lib/automations/meta-send'
import {
  buildLeadTypeRows,
  parseLeadTypeRowId,
  LEAD_BUSINESS_TYPE_QUESTION_BODY,
  LEAD_BUSINESS_TYPE_QUESTION_BUTTON,
  LEAD_AREA_QUESTION,
  LEAD_CAPTURED_REPLY_TEXT,
  type LeadSourceTag,
} from './lead-capture'

export interface LeadCaptureDeps {
  sendText?: typeof engineSendText
  sendInteractiveList?: typeof engineSendInteractiveList
}

interface LeadMessagingArgs {
  userId: string
  businessId: string
  contactId: string
  conversationId: string
}

/**
 * Called right after the demo video is actually sent (greeting
 * outcome 'demo_sent') on the Watnest Demo business — creates or
 * refreshes the lead row and asks "what kind of business do you run?"
 * via an interactive list (5 options, over the 3-button cap).
 *
 * Re-entering the demo flow later (e.g. a repeat "hi" after the 24h
 * throttle lapses) re-asks the question — capture_step resets to
 * 'awaiting_business_type' — but never touches stage/assignee/notes
 * the sales team has since set, and never downgrades stage once it's
 * moved past 'demo_done' (the UPDATE below is guarded on stage='new').
 */
export async function upsertLeadAndAskBusinessType(
  args: LeadMessagingArgs & {
    db: SupabaseClient
    name: string | null
    phone: string
    sourceTag: LeadSourceTag | null
  },
  deps: LeadCaptureDeps = {},
): Promise<void> {
  const { db, userId, businessId, contactId, conversationId, name, phone, sourceTag } = args
  const sendInteractiveList = deps.sendInteractiveList ?? engineSendInteractiveList

  const { data: lead, error } = await db
    .from('leads')
    .upsert(
      {
        business_id: businessId,
        contact_id: contactId,
        name,
        phone,
        source_tag: sourceTag,
        capture_step: 'awaiting_business_type',
      },
      { onConflict: 'contact_id' },
    )
    .select('id')
    .single()
  if (error || !lead) {
    console.error('[leads] upsert failed:', error?.message)
    return
  }

  // Bump new leads to 'demo_done' now that the video actually went
  // out — guarded so a later, more-advanced stage is never rewound.
  await db.from('leads').update({ stage: 'demo_done' }).eq('id', lead.id).eq('stage', 'new')

  await sendInteractiveList({
    userId,
    conversationId,
    contactId,
    bodyText: LEAD_BUSINESS_TYPE_QUESTION_BODY,
    buttonLabel: LEAD_BUSINESS_TYPE_QUESTION_BUTTON,
    sections: [{ rows: buildLeadTypeRows() }],
  }).catch((err) => console.error('[leads] business-type question failed:', err instanceof Error ? err.message : err))
}

export interface LeadReplyResult {
  handled: boolean
}

/** Handles a tap on the business-type list — looks up the contact's
 *  open lead and, if it's awaiting this answer, records it and asks
 *  the area question next. Returns {handled:false} for any reply id
 *  that isn't ours, or when there's no lead awaiting it, so the
 *  webhook falls through to its normal interactive-reply handling. */
export async function handleLeadTypeReply(
  args: LeadMessagingArgs & { db: SupabaseClient; interactiveReplyId: string | null },
  deps: LeadCaptureDeps = {},
): Promise<LeadReplyResult> {
  const { db, userId, businessId, contactId, conversationId, interactiveReplyId } = args
  const businessType = parseLeadTypeRowId(interactiveReplyId)
  if (!businessType) return { handled: false }

  const { data: lead } = await db
    .from('leads')
    .select('id, capture_step')
    .eq('contact_id', contactId)
    .eq('business_id', businessId)
    .maybeSingle()
  if (!lead || lead.capture_step !== 'awaiting_business_type') return { handled: false }

  await db.from('leads').update({ business_type: businessType, capture_step: 'awaiting_area' }).eq('id', lead.id)

  const sendText = deps.sendText ?? engineSendText
  await sendText({ userId, conversationId, contactId, text: LEAD_AREA_QUESTION }).catch((err) =>
    console.error('[leads] area question failed:', err instanceof Error ? err.message : err),
  )
  return { handled: true }
}

/** Handles the free-text answer to "Which area are you in?". Returns
 *  {handled:false} when the contact has no lead currently awaiting an
 *  area, so a normal unrelated message isn't swallowed as an answer. */
export async function handleLeadAreaReply(
  args: LeadMessagingArgs & { db: SupabaseClient; text: string },
  deps: LeadCaptureDeps = {},
): Promise<LeadReplyResult> {
  const { db, userId, businessId, contactId, conversationId, text } = args

  const { data: lead } = await db
    .from('leads')
    .select('id, capture_step')
    .eq('contact_id', contactId)
    .eq('business_id', businessId)
    .maybeSingle()
  if (!lead || lead.capture_step !== 'awaiting_area') return { handled: false }

  const area = text.trim()
  if (!area) return { handled: false }

  await db.from('leads').update({ area, capture_step: 'done' }).eq('id', lead.id)

  const sendText = deps.sendText ?? engineSendText
  await sendText({ userId, conversationId, contactId, text: LEAD_CAPTURED_REPLY_TEXT }).catch((err) =>
    console.error('[leads] captured-reply failed:', err instanceof Error ? err.message : err),
  )
  return { handled: true }
}
