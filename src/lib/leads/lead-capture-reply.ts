/**
 * Handles a tap on a button/list row the guided prospect flow sent
 * (id prefixed "PF:") — split out of lead-capture-webhook.ts purely to
 * keep that file under the repo's ~400-line guideline. Depends on a
 * handful of helpers exported from there (getLead, langOf,
 * enterNameStep, proceedAfterName, restartProspectFlow); re-exported
 * back through lead-capture-webhook.ts so every existing importer
 * keeps working unchanged.
 */
import { engineSendText, engineSendInteractiveButtons, engineSendInteractiveList } from '@/lib/automations/meta-send'
import { startCatalogFlow } from '@/lib/catalog/catalog-webhook'
import {
  buildIntroLine,
  buildRoleStep,
  parseRole,
  buildBusinessTypeStep,
  parseBusinessType,
  buildOtherBusinessTypePrompt,
  parseNameConfirmChoice,
  buildNameOtherPrompt,
  parseDemoOrTalkChoice,
  buildCatalogIntroLine,
  parsePostCatalogChoice,
  buildTalkToUsReply,
  buildBookCallReply,
  buildPricingReply,
  type ProspectLanguage,
} from './lead-capture'
import { parseReturnChoice } from './lead-return'
import { getLead, langOf, enterNameStep, proceedAfterName, restartProspectFlow, type ProspectDispatchArgs, type ProspectResult } from './lead-capture-webhook'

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
    await db.from('leads').update({ capture_step: 'awaiting_role', reask_count: 0 }).eq('id', lead.id)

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
      await db.from('leads').update({ role, capture_step: 'awaiting_business_type_other', reask_count: 0 }).eq('id', lead.id)
      await engineSendText({ userId, conversationId, contactId, text: buildOtherBusinessTypePrompt(lang) })
      return { handled: true }
    }

    await db.from('leads').update({ role, capture_step: 'awaiting_business_type', reask_count: 0 }).eq('id', lead.id)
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
      await db.from('leads').update({ business_type: 'other', capture_step: 'awaiting_business_type_other', reask_count: 0 }).eq('id', lead.id)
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
      await db.from('leads').update({ outcome: 'talk_to_us', capture_step: 'done', reask_count: 0 }).eq('id', lead.id)
      await engineSendText({ userId, conversationId, contactId, text: buildTalkToUsReply(lang) })
      return { handled: true }
    }

    await db.from('leads').update({ outcome: 'see_demo', capture_step: 'in_catalog', reask_count: 0 }).eq('id', lead.id)
    await engineSendText({ userId, conversationId, contactId, text: buildCatalogIntroLine(lang) })
    return startCatalogFlow({ db, userId, businessId, contactId, conversationId, contact })
  }

  if (kind === 'STEP8') {
    if (lead.capture_step !== 'awaiting_post_catalog_choice') return { handled: false }
    const choice = parsePostCatalogChoice(replyId)
    if (!choice) return { handled: false }

    await db.from('leads').update({ outcome: choice === 'book' ? 'book_call' : choice === 'pricing' ? 'pricing' : 'talk_to_us', capture_step: 'done', reask_count: 0 }).eq('id', lead.id)
    const text = choice === 'book' ? buildBookCallReply(lang) : choice === 'pricing' ? buildPricingReply(lang) : buildTalkToUsReply(lang)
    await engineSendText({ userId, conversationId, contactId, text })
    return { handled: true }
  }

  if (kind === 'RETURN') {
    if (lead.capture_step !== 'awaiting_return_choice') return { handled: false }
    const choice = parseReturnChoice(replyId)
    if (!choice) return { handled: false }

    if (choice === 'talk') {
      await db.from('leads').update({ outcome: 'talk_to_us', capture_step: 'done', reask_count: 0 }).eq('id', lead.id)
      await engineSendText({ userId, conversationId, contactId, text: buildTalkToUsReply(lang) })
      return { handled: true }
    }

    return restartProspectFlow({ db, userId, businessId, contactId, conversationId, contact })
  }

  return { handled: false }
}
