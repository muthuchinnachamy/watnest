/**
 * Config + pure logic for the "Hi" / demo-video greeting flow —
 * trigger matching, throttle window, media-staleness check, and the
 * exact reply copy. No DB/network import here on purpose, so every
 * branch is unit-testable with plain Vitest (see demo-greeting.test.ts).
 * The orchestrator that actually sends messages lives in
 * demo-greeting-webhook.ts.
 */

export const GREETING_TRIGGERS = [
  'hi', 'hii', 'hello', 'hai', 'hey', 'vanakkam', 'வணக்கம்', 'demo',
] as const

export const DEMO_THROTTLE_HOURS = 24
export const MEDIA_MAX_AGE_DAYS = 25

export const DEMO_VIDEO_CAPTION =
  'Reply YES to try it free for your shop. Reply STOP to unsubscribe.'

export const REPEAT_GREETING_TEXT = 'Hi again 👋 How can we help you?'

export const YES_REPLY_TEXT =
  'Thank you! Our team will call you shortly to set it up for your shop.'

export const DEMO_INTERESTED_TAG = 'demo_interested'

/** Lowercase, trim, strip punctuation and emoji — so "Hi!! 👋",
 *  "HELLO.", and "  hey  " all normalize the same as the bare
 *  trigger word. */
function normalize(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[!.,?]/g, '')
    .replace(/[\u{1F1E6}-\u{1F1FF}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .trim()
}

/**
 * Matches the fixed greeting word list only. "OFFERS #demo" (a QR
 * standee text) is NOT matched here — it only ever reaches us as
 * matchQrOptIn's parsed {source: 'demo'}, routed explicitly in
 * webhook/route.ts so other QR sources (e.g. "OFFERS #counter") keep
 * going through the existing QR opt-in flow untouched.
 */
export function matchesGreetingTrigger(text: string): boolean {
  const n = normalize(text)
  if (!n) return false
  return (GREETING_TRIGGERS as readonly string[]).includes(n)
}

export function isYesReply(text: string): boolean {
  return normalize(text) === 'yes'
}

export function isWithinThrottle(
  lastDemoSentAt: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!lastDemoSentAt) return false
  const diffMs = now.getTime() - new Date(lastDemoSentAt).getTime()
  return diffMs < DEMO_THROTTLE_HOURS * 60 * 60 * 1000
}

export function isMediaExpired(
  uploadedAt: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!uploadedAt) return true
  const diffMs = now.getTime() - new Date(uploadedAt).getTime()
  return diffMs > MEDIA_MAX_AGE_DAYS * 24 * 60 * 60 * 1000
}

export function firstNameOrFallback(name: string | null | undefined): string {
  const first = name?.trim().split(/\s+/)[0]
  return first || 'there'
}

export function buildWelcomeText(name: string | null | undefined): string {
  const first = firstNameOrFallback(name)
  return (
    `Hi ${first} 👋 Welcome to Watnest!\n` +
    `We help shops turn every customer (new, old and regular) into a regular buyer, with offers, new arrivals and reminders sent on WhatsApp.\n` +
    `Watch this 30-second demo 👇`
  )
}
