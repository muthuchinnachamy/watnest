import type { SupabaseClient } from '@supabase/supabase-js'
import { engineSendText, engineSendInteractiveButtons, engineSendInteractiveList } from '@/lib/automations/meta-send'
import { startCatalogFlow, type CatalogContact, type CatalogLeadTriggerAction } from '@/lib/catalog/catalog-webhook'
import { MENU_KEYWORD_RE } from '@/lib/catalog/catalog-copy'
import { matchesGreetingTrigger, isYesReply } from '@/lib/contacts/demo-greeting'
import {
  LANGUAGE_STEP,
  buildRoleStep,
  buildBusinessTypeStep,
  buildOtherBusinessTypePrompt,
  buildNameConfirmStep,
  buildNameOtherPrompt,
  buildBusinessNamePrompt,
  buildAreaPrompt,
  buildReaskPrefix,
  isUnrelatedFreeText,
  buildDemoOrTalkStep,
  buildPostCatalogStep,
  type ProspectLanguage,
  type LeadSourceTag,
  type BusinessType,
} from './lead-capture'
import { buildOffScriptClosureReply, buildReturnTopicLabel, buildReturnStep } from './lead-return'

export interface LeadMessagingArgs {
  userId: string
  businessId: string
  contactId: string
  conversationId: string
}

export interface ProspectDispatchArgs extends LeadMessagingArgs {
  db: SupabaseClient
  contact: CatalogContact
  now?: Date
}

export interface ProspectResult {
  handled: boolean
}

export interface LeadRow {
  id: string
  capture_step: string
  role: 'owner' | 'individual' | 'other' | null
  name: string | null
  reask_count: number
  business_name: string | null
  business_type: BusinessType | null
  business_type_other: string | null
}

export async function getLead(db: SupabaseClient, businessId: string, contactId: string): Promise<LeadRow | null> {
  const { data } = await db
    .from('leads')
    .select('id, capture_step, role, name, reask_count, business_name, business_type, business_type_other')
    .eq('contact_id', contactId)
    .eq('business_id', businessId)
    .maybeSingle()
  return (data as LeadRow | null) ?? null
}

export function langOf(contact: CatalogContact): ProspectLanguage {
  return contact.language === 'ta' ? 'ta' : 'en'
}

/** Sends step 2 of the mandatory-details block (migration 041):
 *  confirm the WhatsApp profile name if we have one, else go straight
 *  to asking for it as free text. The single place that starts this
 *  block — called right after business-type resolves, instead of
 *  jumping straight to step 6 ("See a demo"). */
export async function enterNameStep(args: {
  db: SupabaseClient
  userId: string
  conversationId: string
  contactId: string
  lead: LeadRow
  lang: ProspectLanguage
}): Promise<ProspectResult> {
  const { db, userId, conversationId, contactId, lead, lang } = args
  if (lead.name && lead.name.trim()) {
    await db.from('leads').update({ capture_step: 'awaiting_name_confirm', reask_count: 0 }).eq('id', lead.id)
    const step = buildNameConfirmStep(lang, lead.name)
    await engineSendInteractiveButtons({ userId, conversationId, contactId, bodyText: step.body, buttons: step.buttons })
  } else {
    await db.from('leads').update({ capture_step: 'awaiting_name_other', reask_count: 0 }).eq('id', lead.id)
    await engineSendText({ userId, conversationId, contactId, text: buildNameOtherPrompt(lang) })
  }
  return { handled: true }
}

/** Once the name is confirmed (or changed), asks for the next
 *  mandatory field per role: shop/business name for an owner, else
 *  straight to area/city (an individual/other's "what they do" is
 *  already captured by the business-type step). */
export async function proceedAfterName(args: {
  db: SupabaseClient
  userId: string
  conversationId: string
  contactId: string
  lead: LeadRow
  lang: ProspectLanguage
}): Promise<ProspectResult> {
  const { db, userId, conversationId, contactId, lead, lang } = args
  if (lead.role === 'owner') {
    await db.from('leads').update({ capture_step: 'awaiting_business_name', reask_count: 0 }).eq('id', lead.id)
    await engineSendText({ userId, conversationId, contactId, text: buildBusinessNamePrompt(lang) })
  } else {
    await db.from('leads').update({ capture_step: 'awaiting_area', reask_count: 0 }).eq('id', lead.id)
    await engineSendText({ userId, conversationId, contactId, text: buildAreaPrompt(lang) })
  }
  return { handled: true }
}

/**
 * Called right after the demo video is actually sent (greeting
 * outcome 'demo_sent') on the Watnest Demo business — creates the
 * lead row at `capture_step = 'awaiting_language'` (the DB default).
 * Never downgrades an existing lead: if one already exists for this
 * contact (e.g. a repeat "hi" after the 24h throttle lapses), `phone`
 * is refreshed and `name` only backfilled while still unset — once
 * confirmed/changed via the mandatory-details block it's never
 * stomped back to the WhatsApp profile name — and everything else
 * (capture_step, role, business_type, stage, assignee, notes...) is
 * left untouched.
 */
export async function recordLeadContact(
  args: LeadMessagingArgs & {
    db: SupabaseClient
    name: string | null
    phone: string
    sourceTag: LeadSourceTag | null
  },
): Promise<void> {
  const { db, businessId, contactId, name, phone, sourceTag } = args

  const { data: existing } = await db.from('leads').select('id, name').eq('contact_id', contactId).maybeSingle()
  if (existing) {
    // Only backfill name from the WhatsApp profile while it's still
    // unset — once the mandatory-details block has confirmed or
    // changed it, a repeat "hi" must never stomp it back.
    const patch: { phone: string; name?: string | null } = { phone }
    if (!existing.name) patch.name = name
    await db.from('leads').update(patch).eq('id', existing.id)
    return
  }

  const { data: lead, error } = await db
    .from('leads')
    .insert({ business_id: businessId, contact_id: contactId, name, phone, source_tag: sourceTag, capture_step: 'awaiting_language' })
    .select('id')
    .single()
  if (error || !lead) {
    console.error('[leads] insert failed:', error?.message)
    return
  }

  // Bump new leads to 'demo_done' now that the video actually went
  // out — guarded so a later, more-advanced stage is never rewound.
  await db.from('leads').update({ stage: 'demo_done' }).eq('id', lead.id).eq('stage', 'new')
}

/** Sends the "welcome back" prompt (name + what was last discussed,
 *  or a generic greeting if there's nothing to reference) and parks
 *  the lead at 'awaiting_return_choice' — called both the first time a
 *  'done' lead messages again, and to re-send the same prompt on a
 *  repeat "hi" while still sitting at that step. */
async function sendReturnPrompt(args: {
  db: SupabaseClient
  userId: string
  conversationId: string
  contactId: string
  lead: LeadRow
  lang: ProspectLanguage
}): Promise<ProspectResult> {
  const { db, userId, conversationId, contactId, lead, lang } = args
  await db.from('leads').update({ capture_step: 'awaiting_return_choice', reask_count: 0 }).eq('id', lead.id)
  const topicLabel = buildReturnTopicLabel(lang, {
    businessName: lead.business_name,
    businessType: lead.business_type,
    businessTypeOther: lead.business_type_other,
  })
  const step = buildReturnStep(lang, lead.name, topicLabel)
  await engineSendInteractiveButtons({ userId, conversationId, contactId, bodyText: step.body, buttons: step.buttons })
  return { handled: true }
}

/** The step keys that expect a specific reply (a button tap, or — for
 *  the three mandatory-details steps — free text) and so fall back to
 *  handleOffScriptFallback when neither matches. Excludes 'in_catalog'
 *  (the catalog module handles its own free text) and 'done' (truly
 *  terminal — re-entered via sendReturnPrompt instead, see
 *  enterProspectFlow below). */
const AWAITING_REPLY_STEPS = new Set([
  'awaiting_language',
  'awaiting_role',
  'awaiting_business_type',
  'awaiting_name_confirm',
  'awaiting_demo_or_talk',
  'awaiting_post_catalog_choice',
  'awaiting_return_choice',
])

/** Shared tail of handleProspectFreeText: a reply that doesn't match
 *  what the current step expects. First miss re-asks the same prompt
 *  once (reusing enterProspectFlow, so every step's re-ask looks
 *  exactly like its first ask); a second miss hands off to the team
 *  and closes the conversation out instead of looping forever or
 *  silently accepting nonsense as the answer. */
async function handleOffScriptFallback(args: ProspectDispatchArgs & { lead: LeadRow; lang: ProspectLanguage }): Promise<ProspectResult> {
  const { db, userId, businessId, contactId, conversationId, contact, lead, lang, now } = args
  if (lead.reask_count === 0) {
    await db.from('leads').update({ reask_count: 1 }).eq('id', lead.id)
    await engineSendText({ userId, conversationId, contactId, text: buildReaskPrefix(lang) })
    return enterProspectFlow({ db, userId, businessId, contactId, conversationId, contact, now })
  }
  await db.from('leads').update({ capture_step: 'done', outcome: 'off_script', reask_count: 0 }).eq('id', lead.id)
  await engineSendText({ userId, conversationId, contactId, text: buildOffScriptClosureReply(lang) })
  return { handled: true }
}

/**
 * Sends (or re-sends, on a repeat "hi") whatever prompt matches the
 * lead's CURRENT step — the single entrypoint for both first contact
 * and a later resume, so there's never a question of "which of two
 * messages fires first": there is only ever one in-flight prompt per
 * step. A no-op if the contact has no lead at all.
 */
export async function enterProspectFlow(args: ProspectDispatchArgs): Promise<ProspectResult> {
  const { db, businessId, contactId, userId, conversationId, contact, now } = args
  const lead = await getLead(db, businessId, contactId)
  if (!lead) return { handled: false }

  const lang = langOf(contact)

  switch (lead.capture_step) {
    case 'awaiting_language':
      await engineSendInteractiveButtons({
        userId,
        conversationId,
        contactId,
        bodyText: LANGUAGE_STEP.body,
        buttons: LANGUAGE_STEP.buttons,
      })
      return { handled: true }
    case 'awaiting_role': {
      const step = buildRoleStep(lang)
      await engineSendInteractiveButtons({ userId, conversationId, contactId, bodyText: step.body, buttons: step.buttons })
      return { handled: true }
    }
    case 'awaiting_business_type': {
      if (lead.role !== 'owner' && lead.role !== 'individual') return { handled: false }
      const step = buildBusinessTypeStep(lang, lead.role)
      await engineSendInteractiveList({
        userId,
        conversationId,
        contactId,
        bodyText: step.body,
        buttonLabel: step.buttonLabel,
        sections: step.sections,
      })
      return { handled: true }
    }
    case 'awaiting_business_type_other':
      await engineSendText({ userId, conversationId, contactId, text: buildOtherBusinessTypePrompt(lang) })
      return { handled: true }
    case 'awaiting_name_confirm': {
      const step = buildNameConfirmStep(lang, lead.name ?? '')
      await engineSendInteractiveButtons({ userId, conversationId, contactId, bodyText: step.body, buttons: step.buttons })
      return { handled: true }
    }
    case 'awaiting_name_other':
      await engineSendText({ userId, conversationId, contactId, text: buildNameOtherPrompt(lang) })
      return { handled: true }
    case 'awaiting_business_name':
      await engineSendText({ userId, conversationId, contactId, text: buildBusinessNamePrompt(lang) })
      return { handled: true }
    case 'awaiting_area':
      await engineSendText({ userId, conversationId, contactId, text: buildAreaPrompt(lang) })
      return { handled: true }
    case 'awaiting_demo_or_talk': {
      const step = buildDemoOrTalkStep(lang)
      await engineSendInteractiveButtons({ userId, conversationId, contactId, bodyText: step.body, buttons: step.buttons })
      return { handled: true }
    }
    case 'awaiting_post_catalog_choice': {
      const step = buildPostCatalogStep(lang)
      await engineSendInteractiveButtons({ userId, conversationId, contactId, bodyText: step.body, buttons: step.buttons })
      return { handled: true }
    }
    case 'in_catalog':
      return startCatalogFlow({ db, userId, businessId, contactId, conversationId, contact, now })
    case 'done':
    case 'awaiting_return_choice':
      return sendReturnPrompt({ db, userId, conversationId, contactId, lead, lang })
    default:
      return { handled: false }
  }
}

/** "Demo" typed by a lead that's already closed out ('done') or
 *  sitting at the return prompt ('awaiting_return_choice') restarts
 *  the guided flow immediately — the same reset restartProspectFlow
 *  already does for "START" — skipping the return prompt entirely. A
 *  no-op for every other capture_step, so typing "demo" mid-flow (e.g.
 *  as a free-text answer) never clobbers in-progress data. */
export async function restartIfReturningDemoKeyword(args: ProspectDispatchArgs): Promise<ProspectResult> {
  const lead = await getLead(args.db, args.businessId, args.contactId)
  if (!lead) return { handled: false }
  if (lead.capture_step !== 'done' && lead.capture_step !== 'awaiting_return_choice') return { handled: false }
  return restartProspectFlow(args)
}

/** Resets contact.language and the lead's funnel fields, then sends
 *  Step 2 (language) again — the "START" keyword, demo business only,
 *  lets anyone replay the guided flow from the top without needing
 *  CLI access to scripts/reset-demo-contact.ts. A no-op if there's no
 *  lead yet (shouldn't happen in practice — recordLeadContact always
 *  runs on first contact, before START could ever be typed). */
export async function restartProspectFlow(args: ProspectDispatchArgs): Promise<ProspectResult> {
  const { db, businessId, contactId, userId, conversationId } = args
  const lead = await getLead(db, businessId, contactId)
  if (!lead) return { handled: false }

  await db.from('contacts').update({ language: null }).eq('id', contactId)
  await db
    .from('leads')
    .update({
      capture_step: 'awaiting_language',
      role: null,
      business_type: null,
      business_type_other: null,
      business_name: null,
      area: null,
      outcome: null,
      reask_count: 0,
    })
    .eq('id', lead.id)

  await engineSendInteractiveButtons({
    userId,
    conversationId,
    contactId,
    bodyText: LANGUAGE_STEP.body,
    buttons: LANGUAGE_STEP.buttons,
  }).catch((err) => console.error('[leads] restart language prompt failed:', err instanceof Error ? err.message : err))
  return { handled: true }
}

// handleProspectReply (button/list taps, "PF:" ids) lives in
// lead-capture-reply.ts — re-exported here so every existing importer
// of this module keeps working unchanged. Split out purely to keep
// this file under the repo's ~400-line guideline.
export { handleProspectReply, type HandleProspectReplyArgs } from './lead-capture-reply'

export interface HandleProspectFreeTextArgs extends ProspectDispatchArgs {
  text: string
}

/** Handles every free-text answer this flow asks for: "what kind of
 *  business or work is it?" (role='other', or business_type='other'
 *  picked off the list), the changed name, the shop/business name,
 *  and area/city (migration 041). Returns {handled:false} when the
 *  lead isn't currently awaiting any of these answers.
 *
 *  For the three mandatory-details steps (name/business name/area), a
 *  blank reply or the MENU keyword is treated as unrelated and
 *  re-asked once (politely, in the contact's language) instead of
 *  being saved as the literal answer — tracked via `reask_count`,
 *  reset to 0 whenever a step is entered or successfully answered. A
 *  second unrelated-looking reply is accepted as-is, so a contact can
 *  never get stuck. */
export async function handleProspectFreeText(args: HandleProspectFreeTextArgs): Promise<ProspectResult> {
  if (args.contact.opt_in_status === 'no') return { handled: false }
  const { db, businessId, contactId, userId, conversationId, contact, text } = args

  const lead = await getLead(db, businessId, contactId)
  if (!lead) return { handled: false }

  const lang = langOf(contact)
  const answer = text.trim()

  if (lead.capture_step === 'awaiting_business_type_other') {
    if (!answer || isUnrelatedFreeText(text)) {
      if (lead.reask_count === 0) {
        await db.from('leads').update({ reask_count: 1 }).eq('id', lead.id)
        await engineSendText({ userId, conversationId, contactId, text: buildReaskPrefix(lang) + buildOtherBusinessTypePrompt(lang) })
        return { handled: true }
      }
      return handleOffScriptFallback({ ...args, lead, lang })
    }
    await db.from('leads').update({ business_type: 'other', business_type_other: answer }).eq('id', lead.id)
    return enterNameStep({ db, userId, conversationId, contactId, lead, lang })
  }

  if (lead.capture_step === 'awaiting_name_other') {
    if (isUnrelatedFreeText(text)) {
      if (lead.reask_count === 0) {
        await db.from('leads').update({ reask_count: 1 }).eq('id', lead.id)
        await engineSendText({ userId, conversationId, contactId, text: buildReaskPrefix(lang) + buildNameOtherPrompt(lang) })
        return { handled: true }
      }
      return handleOffScriptFallback({ ...args, lead, lang })
    }
    await db.from('leads').update({ name: answer || lead.name, reask_count: 0 }).eq('id', lead.id)
    return proceedAfterName({ db, userId, conversationId, contactId, lead, lang })
  }

  if (lead.capture_step === 'awaiting_business_name') {
    if (isUnrelatedFreeText(text)) {
      if (lead.reask_count === 0) {
        await db.from('leads').update({ reask_count: 1 }).eq('id', lead.id)
        await engineSendText({ userId, conversationId, contactId, text: buildReaskPrefix(lang) + buildBusinessNamePrompt(lang) })
        return { handled: true }
      }
      return handleOffScriptFallback({ ...args, lead, lang })
    }
    await db.from('leads').update({ business_name: answer, capture_step: 'awaiting_area', reask_count: 0 }).eq('id', lead.id)
    await engineSendText({ userId, conversationId, contactId, text: buildAreaPrompt(lang) })
    return { handled: true }
  }

  if (lead.capture_step === 'awaiting_area') {
    if (isUnrelatedFreeText(text)) {
      if (lead.reask_count === 0) {
        await db.from('leads').update({ reask_count: 1 }).eq('id', lead.id)
        await engineSendText({ userId, conversationId, contactId, text: buildReaskPrefix(lang) + buildAreaPrompt(lang) })
        return { handled: true }
      }
      return handleOffScriptFallback({ ...args, lead, lang })
    }
    await db.from('leads').update({ area: answer, capture_step: 'awaiting_demo_or_talk', reask_count: 0 }).eq('id', lead.id)
    const step = buildDemoOrTalkStep(lang)
    await engineSendInteractiveButtons({ userId, conversationId, contactId, bodyText: step.body, buttons: step.buttons })
    return { handled: true }
  }

  // Every other step that's still waiting on a specific reply (a
  // button tap, which this function never sees) gets the same
  // re-ask-once-then-close-out treatment — a free-text reply at e.g.
  // the language or role buttons previously just went unanswered.
  // Universal control words are excluded so they keep behaving exactly
  // as before: a greeting/"demo"/"yes" must fall through to
  // handleGreetingMessage (which resumes the SAME step via
  // enterProspectFlow, not an off-script miss), and MENU must still
  // jump to the catalog regardless of where the contact currently is.
  if (
    AWAITING_REPLY_STEPS.has(lead.capture_step) &&
    !matchesGreetingTrigger(text) &&
    !isYesReply(text) &&
    !MENU_KEYWORD_RE.test(text.trim())
  ) {
    return handleOffScriptFallback({ ...args, lead, lang })
  }

  return { handled: false }
}

/** True exactly when the lead is sitting at 'in_catalog' — i.e. the
 *  very next qualifying catalog action will be their FIRST one, and
 *  step 8's buttons are about to follow. Lets the webhook suppress
 *  the catalog's own trailing Interested buttons so only one
 *  interactive message goes out for this turn. */
export async function isAwaitingFirstCatalogAction(
  db: SupabaseClient,
  businessId: string,
  contactId: string,
): Promise<boolean> {
  const lead = await getLead(db, businessId, contactId)
  return lead?.capture_step === 'in_catalog'
}

/** Called after a qualifying catalog action (Interested / Ask details
 *  / Visit shop / Talk to shop) — sends Step 8's CTA buttons. A no-op
 *  once the lead has moved past 'in_catalog' (not their first action,
 *  or they never went through this funnel to reach the catalog in the
 *  first place — e.g. they reached it via a bare "MENU"). */
export async function recordFirstCatalogActionForLead(
  args: ProspectDispatchArgs & { action: CatalogLeadTriggerAction },
): Promise<void> {
  const { db, businessId, contactId, userId, conversationId, contact } = args
  const lead = await getLead(db, businessId, contactId)
  if (!lead || lead.capture_step !== 'in_catalog') return

  await db.from('leads').update({ capture_step: 'awaiting_post_catalog_choice' }).eq('id', lead.id)
  const lang = langOf(contact)
  const step = buildPostCatalogStep(lang)
  await engineSendInteractiveButtons({ userId, conversationId, contactId, bodyText: step.body, buttons: step.buttons }).catch(
    (err) => console.error('[leads] step 8 CTA failed:', err instanceof Error ? err.message : err),
  )
}
