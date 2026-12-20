/**
 * Two additions to the guided prospect flow (lead-capture.ts),
 * factored out here to keep that file under the repo's ~400-line
 * guideline:
 *
 * 1. Off-script fallback — a reply that doesn't match anything the
 *    current step expects (after one re-ask) hands off to the team
 *    and closes the conversation out, instead of a button-only step
 *    going silent or a free-text step silently accepting nonsense as
 *    the literal answer (see handleOffScriptFallback in
 *    lead-capture-webhook.ts).
 * 2. Returning-lead re-engagement — a lead that's already 'done' and
 *    messages again gets a "welcome back / see the demo again or talk
 *    to our team?" prompt (naming what was last discussed) instead of
 *    jumping straight back into the catalog.
 */
import type { InteractiveButton } from '@/lib/whatsapp/meta-api'
import {
  OWNER_BUSINESS_TYPES,
  INDIVIDUAL_BUSINESS_TYPES,
  OWNER_TYPE_TITLES,
  INDIVIDUAL_TYPE_TITLES,
  type ProspectLanguage,
  type BusinessType,
} from './lead-capture'

/** "Demo" typed by a lead that's already closed out ('done') or
 *  sitting at the post-closure return prompt restarts the guided flow
 *  immediately — see restartIfReturningDemoKeyword in
 *  lead-capture-webhook.ts. Distinct from the plain-greeting "Demo"
 *  match elsewhere, which only fires on a lead's FIRST contact. */
export const DEMO_KEYWORD_RE = /^demo$/i

export function buildOffScriptClosureReply(lang: ProspectLanguage): string {
  if (lang === 'ta') {
    return 'மன்னிக்கவும், அதை என்னால் புரிந்துகொள்ள முடியவில்லை. 🙏 எங்கள் குழு விரைவில் உங்களை நேரடியாக தொடர்பு கொள்ளும். நல்ல நாள்!'
  }
  return "Sorry, I couldn't quite follow that. 🙏 Our team will reach out to you directly shortly. Have a great day!"
}

/** Picks the most specific thing to remind a returning lead about:
 *  their business name, else their business type's label (own or
 *  typed-in-as-"other"), else null — a generic "welcome back" with no
 *  topic reference. */
export function buildReturnTopicLabel(
  lang: ProspectLanguage,
  args: { businessName: string | null; businessType: BusinessType | null; businessTypeOther: string | null },
): string | null {
  const { businessName, businessType, businessTypeOther } = args
  if (businessName && businessName.trim()) return businessName.trim()
  if (businessType === 'other') return businessTypeOther && businessTypeOther.trim() ? businessTypeOther.trim() : null
  if (businessType && (OWNER_BUSINESS_TYPES as readonly string[]).includes(businessType)) {
    const titles = OWNER_TYPE_TITLES[businessType as (typeof OWNER_BUSINESS_TYPES)[number]]
    return lang === 'ta' ? titles.ta : titles.en
  }
  if (businessType && (INDIVIDUAL_BUSINESS_TYPES as readonly string[]).includes(businessType)) {
    const titles = INDIVIDUAL_TYPE_TITLES[businessType as (typeof INDIVIDUAL_BUSINESS_TYPES)[number]]
    return lang === 'ta' ? titles.ta : titles.en
  }
  return null
}

export function buildReturnStep(
  lang: ProspectLanguage,
  name: string | null,
  topicLabel: string | null,
): { body: string; buttons: InteractiveButton[] } {
  const greetedName = name && name.trim() ? name.trim() : null
  if (lang === 'ta') {
    const hello = greetedName ? `வணக்கம், ${greetedName}!` : 'வணக்கம்!'
    const body = topicLabel
      ? `${hello} கடைசியாக நாம் Watnest-ஐ ${topicLabel}-க்காக பேசியிருந்தோம். மீண்டும் டெமோ பார்க்க வேண்டுமா, அல்லது எங்கள் குழுவிடம் பேச வேண்டுமா?`
      : `${hello} மீண்டும் வருகை தந்தமைக்கு நன்றி. மீண்டும் டெமோ பார்க்க வேண்டுமா, அல்லது எங்கள் குழுவிடம் பேச வேண்டுமா?`
    return {
      body,
      buttons: [
        { id: 'PF:RETURN:demo', title: 'டெமோ பார்க்க' },
        { id: 'PF:RETURN:talk', title: 'பேச விரும்புகிறேன்' },
      ],
    }
  }
  const hello = greetedName ? `Hi ${greetedName}!` : 'Hi!'
  const body = topicLabel
    ? `${hello} Last time we talked about Watnest for ${topicLabel}. Want to see the demo again, or talk to our team?`
    : `${hello} Welcome back. Want to see the demo again, or talk to our team?`
  return {
    body,
    buttons: [
      { id: 'PF:RETURN:demo', title: 'See demo again' },
      { id: 'PF:RETURN:talk', title: 'Talk to our team' },
    ],
  }
}

export type ReturnChoice = 'demo' | 'talk'

export function parseReturnChoice(id: string | null | undefined): ReturnChoice | null {
  if (!id || !id.startsWith('PF:RETURN:')) return null
  const value = id.slice('PF:RETURN:'.length)
  return value === 'demo' || value === 'talk' ? value : null
}
