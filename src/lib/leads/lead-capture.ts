/**
 * Config + pure logic for Watnest's own lead-capture sequence (M1-5
 * item 3): after the demo video, ask business type via an interactive
 * list (5 options — over the 3-button cap, see meta-api.ts's
 * INTERACTIVE_LIMITS.maxButtons), then "Which area?" as free text.
 * No DB/network import here — see lead-capture-webhook.ts for the
 * orchestrator that sends messages and writes the `leads` row.
 */

/** QR standee/flyer/expo-badge text tags that feed the lead pipeline
 *  (as opposed to a shop's own coupon qr_tag). 'demo' is the original
 *  plain-greeting-number source; the other three are Watnest's own
 *  marketing channels for this number. */
export const LEAD_SOURCE_TAGS = ['demo', 'expo', 'paper', 'web'] as const
export type LeadSourceTag = (typeof LEAD_SOURCE_TAGS)[number]

export function isLeadSourceTag(tag: string | null): tag is LeadSourceTag {
  return tag !== null && (LEAD_SOURCE_TAGS as readonly string[]).includes(tag)
}

export const LEAD_BUSINESS_TYPES = ['dress', 'grocery', 'restaurant', 'builder', 'other'] as const
export type LeadBusinessType = (typeof LEAD_BUSINESS_TYPES)[number]

const LEAD_TYPE_ROW_PREFIX = 'lead_type_'

export interface LeadTypeRow {
  id: string
  title: string
}

export function buildLeadTypeRows(): LeadTypeRow[] {
  return LEAD_BUSINESS_TYPES.map((type) => ({
    id: `${LEAD_TYPE_ROW_PREFIX}${type}`,
    title: type.charAt(0).toUpperCase() + type.slice(1),
  }))
}

/** Parses a tapped list row's id back into a business type, or null
 *  if it isn't one of ours (so the webhook can fall through cleanly
 *  for any other interactive reply it wasn't expecting). */
export function parseLeadTypeRowId(id: string | null | undefined): LeadBusinessType | null {
  if (!id || !id.startsWith(LEAD_TYPE_ROW_PREFIX)) return null
  const value = id.slice(LEAD_TYPE_ROW_PREFIX.length)
  return (LEAD_BUSINESS_TYPES as readonly string[]).includes(value) ? (value as LeadBusinessType) : null
}

export const LEAD_BUSINESS_TYPE_QUESTION_BODY = 'One more thing — what kind of business do you run?'
export const LEAD_BUSINESS_TYPE_QUESTION_BUTTON = 'Choose'
export const LEAD_AREA_QUESTION = 'Which area are you in?'
export const LEAD_CAPTURED_REPLY_TEXT =
  'Thanks! Our team will call you shortly to set it up for your shop.'
