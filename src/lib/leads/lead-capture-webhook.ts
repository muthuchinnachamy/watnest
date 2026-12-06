import type { SupabaseClient } from '@supabase/supabase-js'
import { engineSendText, engineSendInteractiveButtons, engineSendInteractiveList } from '@/lib/automations/meta-send'
import { startCatalogFlow, type CatalogContact, type CatalogLeadTriggerAction } from '@/lib/catalog/catalog-webhook'
import {
  LANGUAGE_STEP,
  buildIntroLine,
  buildRoleStep,
  parseRole,
  buildBusinessTypeStep,
  parseBusinessType,
  buildOtherBusinessTypePrompt,
  buildNameConfirmStep,
  parseNameConfirmChoice,
  buildNameOtherPrompt,
  buildBusinessNamePrompt,
  buildAreaPrompt,
  buildReaskPrefix,
  isUnrelatedFreeText,
  buildDemoOrTalkStep,
  parseDemoOrTalkChoice,
  buildCatalogIntroLine,
  buildPostCatalogStep,
  parsePostCatalogChoice,
  buildTalkToUsReply,
  buildBookCallReply,
  buildPricingReply,
  type ProspectLanguage,
  type LeadSourceTag,
} from './lead-capture'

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

interface LeadRow {
  id: string
  capture_step: string
  role: 'owner' | 'individual' | 'other' | null
  name: string | null
  reask_count: number
}

async function getLead(db: SupabaseClient, businessId: string, contactId: string): Promise<LeadRow | null> {
  const { data } = await db
    .from('leads')
    .select('id, capture_step, role, name, reask_count')
    .eq('contact_id', contactId)
    .eq('business_id', businessId)
    .maybeSingle()
  return (data as LeadRow | null) ?? null
}

function langOf(contact: CatalogContact): ProspectLanguage {
  return contact.language === 'ta' ? 'ta' : 'en'
}

/** Sends step 2 of the mandatory-details block (migration 041):
 *  confirm the WhatsApp profile name if we have one, else go straight
 *  to asking for it as free text. The single place that starts this
 *  block — called right after business-type resolves, instead of
 *  jumping straight to step 6 ("See a demo"). */
async function enterNameStep(args: {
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
async function proceedAfterName(args: {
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
    case 'done':
      return startCatalogFlow({ db, userId, businessId, contactId, conversationId, contact, now })
    default:
      return { handled: false }
  }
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

export interface HandleProspectReplyArgs extends ProspectDispatchArgs {
  replyId: string
}

/** Handles a tap on a button/list row THIS flow sent (id prefixed
 *  "PF:"). Returns handled:false for any other id, or when the lead
 *  isn't actually at the step that reply id belongs to (stale tap on
 *  an old message), so the webhook falls through unchanged. */
export async function handleProspectReply(args: HandleProspectReplyArgs): Promise<ProspectResult> {
  if (!args.replyId.startsWith('PF:')) return { handled: false }
  if (args.contact.opt_in_status === 'no') return { handled: false }

  const { db, businessId, contactId, userId, conversationId, contact, replyId } = args
  const lead = await getLead(db, businessId, contactId)
  if (!lead) return { handled: false }

  const parts = replyId.split(':')
  const kind = parts[1]

  if (kind === 'LANG') {
    if (lead.capture_step !== 'awaiting_language') return { handled: false }
    const chosen: ProspectLanguage = parts[2] === 'ta' ? 'ta' : 'en'
    await db.from('contacts').update({ language: chosen }).eq('id', contactId)
    await db.from('leads').update({ capture_step: 'awaiting_role' }).eq('id', lead.id)

    await engineSendText({ userId, conversationId, contactId, text: buildIntroLine(chosen) })
    const step = buildRoleStep(chosen)
    await engineSendInteractiveButtons({ userId, conversationId, contactId, bodyText: step.body, buttons: step.buttons })
    return { handled: true }
  }

  const lang = langOf(contact)

  if (kind === 'ROLE') {
    if (lead.capture_step !== 'awaiting_role') return { handled: false }
    const role = parseRole(replyId)
    if (!role) return { handled: false }

    if (role === 'other') {
      await db.from('leads').update({ role, capture_step: 'awaiting_business_type_other' }).eq('id', lead.id)
      await engineSendText({ userId, conversationId, contactId, text: buildOtherBusinessTypePrompt(lang) })
      return { handled: true }
    }

    await db.from('leads').update({ role, capture_step: 'awaiting_business_type' }).eq('id', lead.id)
    const step = buildBusinessTypeStep(lang, role)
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

  if (kind === 'BTYPE') {
    if (lead.capture_step !== 'awaiting_business_type') return { handled: false }
    const businessType = parseBusinessType(replyId)
    if (!businessType) return { handled: false }

    if (businessType === 'other') {
      await db.from('leads').update({ business_type: 'other', capture_step: 'awaiting_business_type_other' }).eq('id', lead.id)
      await engineSendText({ userId, conversationId, contactId, text: buildOtherBusinessTypePrompt(lang) })
      return { handled: true }
    }

    await db.from('leads').update({ business_type: businessType }).eq('id', lead.id)
    return enterNameStep({ db, userId, conversationId, contactId, lead, lang })
  }

  if (kind === 'NAME') {
    if (lead.capture_step !== 'awaiting_name_confirm') return { handled: false }
    const choice = parseNameConfirmChoice(replyId)
    if (!choice) return { handled: false }

    if (choice === 'change') {
      await db.from('leads').update({ capture_step: 'awaiting_name_other', reask_count: 0 }).eq('id', lead.id)
      await engineSendText({ userId, conversationId, contactId, text: buildNameOtherPrompt(lang) })
      return { handled: true }
    }

    return proceedAfterName({ db, userId, conversationId, contactId, lead, lang })
  }

  if (kind === 'STEP6') {
    if (lead.capture_step !== 'awaiting_demo_or_talk') return { handled: false }
    const choice = parseDemoOrTalkChoice(replyId)
    if (!choice) return { handled: false }

    if (choice === 'talk') {
      await db.from('leads').update({ outcome: 'talk_to_us', capture_step: 'done' }).eq('id', lead.id)
      await engineSendText({ userId, conversationId, contactId, text: buildTalkToUsReply(lang) })
      return { handled: true }
    }

    await db.from('leads').update({ outcome: 'see_demo', capture_step: 'in_catalog' }).eq('id', lead.id)
    await engineSendText({ userId, conversationId, contactId, text: buildCatalogIntroLine(lang) })
    return startCatalogFlow({ db, userId, businessId, contactId, conversationId, contact })
  }

  if (kind === 'STEP8') {
    if (lead.capture_step !== 'awaiting_post_catalog_choice') return { handled: false }
    const choice = parsePostCatalogChoice(replyId)
    if (!choice) return { handled: false }

    await db.from('leads').update({ outcome: choice === 'book' ? 'book_call' : choice === 'pricing' ? 'pricing' : 'talk_to_us', capture_step: 'done' }).eq('id', lead.id)
    const text = choice === 'book' ? buildBookCallReply(lang) : choice === 'pricing' ? buildPricingReply(lang) : buildTalkToUsReply(lang)
    await engineSendText({ userId, conversationId, contactId, text })
    return { handled: true }
  }

  return { handled: false }
}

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
    if (!answer) return { handled: false }
    await db.from('leads').update({ business_type: 'other', business_type_other: answer }).eq('id', lead.id)
    return enterNameStep({ db, userId, conversationId, contactId, lead, lang })
  }

  if (lead.capture_step === 'awaiting_name_other') {
    if (isUnrelatedFreeText(text) && lead.reask_count === 0) {
      await db.from('leads').update({ reask_count: 1 }).eq('id', lead.id)
      await engineSendText({ userId, conversationId, contactId, text: buildReaskPrefix(lang) + buildNameOtherPrompt(lang) })
      return { handled: true }
    }
    await db.from('leads').update({ name: answer || lead.name, reask_count: 0 }).eq('id', lead.id)
    return proceedAfterName({ db, userId, conversationId, contactId, lead, lang })
  }

  if (lead.capture_step === 'awaiting_business_name') {
    if (isUnrelatedFreeText(text) && lead.reask_count === 0) {
      await db.from('leads').update({ reask_count: 1 }).eq('id', lead.id)
      await engineSendText({ userId, conversationId, contactId, text: buildReaskPrefix(lang) + buildBusinessNamePrompt(lang) })
      return { handled: true }
    }
    await db.from('leads').update({ business_name: answer, capture_step: 'awaiting_area', reask_count: 0 }).eq('id', lead.id)
    await engineSendText({ userId, conversationId, contactId, text: buildAreaPrompt(lang) })
    return { handled: true }
  }

  if (lead.capture_step === 'awaiting_area') {
    if (isUnrelatedFreeText(text) && lead.reask_count === 0) {
      await db.from('leads').update({ reask_count: 1 }).eq('id', lead.id)
      await engineSendText({ userId, conversationId, contactId, text: buildReaskPrefix(lang) + buildAreaPrompt(lang) })
      return { handled: true }
    }
    await db.from('leads').update({ area: answer, capture_step: 'awaiting_demo_or_talk', reask_count: 0 }).eq('id', lead.id)
    const step = buildDemoOrTalkStep(lang)
    await engineSendInteractiveButtons({ userId, conversationId, contactId, bodyText: step.body, buttons: step.buttons })
    return { handled: true }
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
