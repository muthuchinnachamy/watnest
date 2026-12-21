/**
 * Pure, client-safe helpers for the QR standee opt-in flow (T4).
 *
 * Deliberately has ZERO imports beyond this — src/components/settings/
 * qr-optin-panel.tsx (a 'use client' component) imports from this file
 * to render the QR/wa.me link. Anything that needs engineSendText,
 * recordOptIn, or a Supabase client (and therefore transitively pulls
 * in src/lib/whatsapp/encryption.ts's Node `crypto` + ENCRYPTION_KEY)
 * belongs in qr-optin-webhook.ts instead — mixing the two into one
 * module would drag server-only code into the client bundle.
 */

/**
 * The fixed small-print line shown on every printed standee. Not
 * stored per-account or editable — it's compliance boilerplate, not
 * marketing copy — but appended to consent_text (see
 * qr-optin-webhook.ts) so the audit trail records exactly what the
 * customer was told, not just what they typed.
 */
export const STANDEE_SMALL_PRINT =
  "We'll send offers on WhatsApp. Reply STOP anytime."

/**
 * Matches a wa.me-prefilled QR opt-in message: "OFFERS #<source>",
 * case-insensitive, whole message. Deliberately NOT routed through
 * consent-keywords.ts's normalize() — that strips '#' as punctuation,
 * which would destroy the one character this pattern depends on.
 *
 * Bare "OFFERS" (no '#') never matches this regex, so it falls
 * through untouched to classifyConsentKeyword()'s existing opt-in
 * list (source='keyword') — that's what keeps "plain OFFERS" on the
 * T3 path per the spec, with zero special-casing needed here.
 */
const QR_OPTIN_RE = /^offers\s*#\s*([a-z0-9_-]+)$/i

export interface QrOptInMatch {
  source: string
}

export function matchQrOptIn(text: string): QrOptInMatch | null {
  const trimmed = text.trim().toLowerCase().replace(/\s+/g, ' ')
  const m = trimmed.match(QR_OPTIN_RE)
  if (!m) return null
  return { source: m[1] }
}

/**
 * Matches bare "OFFERS"/"OFFER" (no '#tag' suffix) — the "no tag"
 * case in the qr_tag routing rules (M1-4 gap-close): this and an
 * unrecognized "OFFERS #<tag>" are both meant to opt the contact in to
 * the receiving business with channel='keyword' and the welcome
 * offer, same as a genuine registered tag would, just without a
 * per-standee channel label. Deliberately a fixed, non-configurable
 * match (unlike classifyConsentKeyword's account-customizable opt-in
 * list) — this is specifically the "OFFERS" keyword, not whichever
 * words an account has configured for generic opt-in.
 */
const BARE_OFFERS_RE = /^offers?$/i

export function isBareOffersKeyword(text: string): boolean {
  return BARE_OFFERS_RE.test(text.trim())
}

/**
 * Turns a free-typed custom source label into the same clean,
 * single-token shape the regex above expects — used when generating
 * the wa.me link text (src/components/settings/qr-optin-panel.tsx) so
 * whatever a shop owner types always round-trips through WhatsApp and
 * back into a parseable source.
 */
export function slugifySource(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/**
 * Builds the wa.me link the printed QR/standee points at, from a
 * whatsapp_accounts.display_phone value (Meta's own formatting, e.g.
 * "91 99947 77298") — wa.me needs digits only, country code included,
 * no leading '+'. Returns null when there's no number yet (no
 * connected account), so the caller can show a "connect first"
 * message instead of a broken link.
 */
export function buildOptInWaLink(displayPhone: string | null | undefined, waText: string): string | null {
  const digits = displayPhone?.replace(/\D/g, '') || ''
  if (!digits) return null
  return `https://wa.me/${digits}?text=${encodeURIComponent(waText)}`
}
