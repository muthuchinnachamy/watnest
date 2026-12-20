/**
 * Config + pure logic for Watnest's own prospect flow (STATUS.md
 * pending item 1's full replacement): one guided conversation, one
 * prompt at a time, each waiting for a reply before the next —
 *   1 demo video -> 2 language -> 3 intro line -> 4 role ->
 *   5 business type (role-dependent) -> 6 demo-or-talk ->
 *   7 catalog (intro + main menu) -> 8 post-catalog-action CTA
 * No DB/network import here — see lead-capture-webhook.ts for the
 * orchestrator that sends messages and writes the `leads` row.
 *
 * Reply ids are colon-delimited like the catalog module's "CAT:..."
 * (src/lib/catalog/catalog-webhook.ts) — "PF:" (Prospect Flow) here:
 *   PF:LANG:<en|ta>
 *   PF:ROLE:<owner|individual|other>
 *   PF:BTYPE:<dress|grocery|restaurant|builder|other>           (owner branch)
 *   PF:BTYPE:<insurance_agent|real_estate_agent|other>          (individual branch)
 *   PF:NAME:<yes|change>
 *   PF:STEP6:<demo|talk>
 *   PF:STEP8:<book|pricing|talk>
 *
 * Mandatory-details block (migration 041) sits between business-type
 * resolution and step 6 ("See a demo"): confirm/change the WhatsApp
 * profile name, then shop/business name + area (owner) or just area
 * (individual/other — "what they do" is already captured by the
 * business-type step itself). Phone always comes from WhatsApp and is
 * never asked here.
 */
import type { InteractiveButton, InteractiveListSection } from '@/lib/whatsapp/meta-api'
import { MENU_KEYWORD_RE } from '@/lib/catalog/catalog-copy'

export type ProspectLanguage = 'en' | 'ta'

/** QR standee/flyer/expo-badge text tags that feed the prospect flow
 *  (as opposed to a shop's own coupon qr_tag). 'demo' is the original
 *  plain-greeting-number source; the other three are Watnest's own
 *  marketing channels for this number. */
export const LEAD_SOURCE_TAGS = ['demo', 'expo', 'paper', 'web'] as const
export type LeadSourceTag = (typeof LEAD_SOURCE_TAGS)[number]

export function isLeadSourceTag(tag: string | null): tag is LeadSourceTag {
  return tag !== null && (LEAD_SOURCE_TAGS as readonly string[]).includes(tag)
}

export const PF_PREFIX = 'PF:'

// ============================================================
// Step 2: language (same prompt/ids the catalog module uses for its
// own language step — this step replaces that one entirely for the
// demo business; by the time step 7 starts the catalog, contact.language
// is already set, so the catalog jumps straight to its main menu).
// ============================================================

export const LANGUAGE_STEP = {
  body: 'Please choose your language / மொழியைத் தேர்ந்தெடுக்கவும்',
  buttons: [
    { id: 'PF:LANG:en', title: 'English' },
    { id: 'PF:LANG:ta', title: 'தமிழ்' },
  ] satisfies InteractiveButton[],
}

// ============================================================
// Step 3: one-line intro (plain text, no reply expected).
// ============================================================

export function buildIntroLine(lang: ProspectLanguage): string {
  if (lang === 'ta') {
    return 'Watnest வாட்ஸ்அப்பில் சலுகைகள், நினைவூட்டல்கள் மற்றும் விசாரணைகளை தானியக்கமாக்குகிறது — எந்த தொழிலுக்கும் ஏற்றவாறு.'
  }
  return 'Watnest automates offers, reminders and enquiries on WhatsApp — customised for any business.'
}

// ============================================================
// Step 4: role.
// ============================================================

export type ProspectRole = 'owner' | 'individual' | 'other'

export function buildRoleStep(lang: ProspectLanguage): { body: string; buttons: InteractiveButton[] } {
  if (lang === 'ta') {
    return {
      body: 'நீங்கள் யார்?',
      buttons: [
        { id: 'PF:ROLE:owner', title: 'வணிக உரிமையாளர்' },
        { id: 'PF:ROLE:individual', title: 'ஏஜெண்ட் / தனிநபர்' },
        { id: 'PF:ROLE:other', title: 'மற்றவை' },
      ],
    }
  }
  return {
    body: 'Are you a...',
    buttons: [
      { id: 'PF:ROLE:owner', title: 'Business owner' },
      { id: 'PF:ROLE:individual', title: 'Agent or individual' },
      { id: 'PF:ROLE:other', title: 'Other' },
    ],
  }
}

export function parseRole(id: string | null | undefined): ProspectRole | null {
  if (!id || !id.startsWith('PF:ROLE:')) return null
  const value = id.slice('PF:ROLE:'.length)
  return value === 'owner' || value === 'individual' || value === 'other' ? value : null
}

// ============================================================
// Step 5: business type — role-dependent list. 'other' is shared by
// both branches and by role='other' itself (which skips the list
// entirely and asks the free-text question directly).
// ============================================================

export const OWNER_BUSINESS_TYPES = ['dress', 'grocery', 'restaurant', 'builder', 'other'] as const
export const INDIVIDUAL_BUSINESS_TYPES = ['insurance_agent', 'real_estate_agent', 'other'] as const
export type BusinessType = (typeof OWNER_BUSINESS_TYPES)[number] | (typeof INDIVIDUAL_BUSINESS_TYPES)[number]

export const OWNER_TYPE_TITLES: Record<(typeof OWNER_BUSINESS_TYPES)[number], { en: string; ta: string }> = {
  dress: { en: 'Dress / Textile', ta: 'ஆடை / துணி' },
  grocery: { en: 'Grocery', ta: 'மளிகை' },
  restaurant: { en: 'Restaurant', ta: 'உணவகம்' },
  builder: { en: 'Builder / Contractor', ta: 'கட்டுமானம்' },
  other: { en: 'Other', ta: 'மற்றவை' },
}

export const INDIVIDUAL_TYPE_TITLES: Record<(typeof INDIVIDUAL_BUSINESS_TYPES)[number], { en: string; ta: string }> = {
  insurance_agent: { en: 'Insurance agent', ta: 'காப்பீட்டு முகவர்' },
  real_estate_agent: { en: 'Real estate agent', ta: 'ரியல் எஸ்டேட் முகவர்' },
  other: { en: 'Other', ta: 'மற்றவை' },
}

export function buildBusinessTypeStep(
  lang: ProspectLanguage,
  role: 'owner' | 'individual',
): { body: string; buttonLabel: string; sections: InteractiveListSection[] } {
  const rows =
    role === 'owner'
      ? OWNER_BUSINESS_TYPES.map((key) => ({ id: `PF:BTYPE:${key}`, title: lang === 'ta' ? OWNER_TYPE_TITLES[key].ta : OWNER_TYPE_TITLES[key].en }))
      : INDIVIDUAL_BUSINESS_TYPES.map((key) => ({
          id: `PF:BTYPE:${key}`,
          title: lang === 'ta' ? INDIVIDUAL_TYPE_TITLES[key].ta : INDIVIDUAL_TYPE_TITLES[key].en,
        }))
  return {
    body: lang === 'ta' ? 'உங்கள் பணியை எது சிறப்பாக விவரிக்கிறது?' : 'Which best describes your work?',
    buttonLabel: lang === 'ta' ? 'தேர்வு' : 'Choose',
    sections: [{ rows }],
  }
}

export function parseBusinessType(id: string | null | undefined): BusinessType | null {
  if (!id || !id.startsWith('PF:BTYPE:')) return null
  const value = id.slice('PF:BTYPE:'.length)
  return (
    [...OWNER_BUSINESS_TYPES, ...INDIVIDUAL_BUSINESS_TYPES] as readonly string[]
  ).includes(value)
    ? (value as BusinessType)
    : null
}

export function buildOtherBusinessTypePrompt(lang: ProspectLanguage): string {
  if (lang === 'ta') return 'பரவாயில்லை — அது என்ன வகையான தொழில் அல்லது பணி?'
  return 'No problem — what kind of business or work is it?'
}

// ============================================================
// Mandatory details (migration 041) — name confirm/change, then
// business name (owner) or nothing extra (individual/other), then
// area/city. Inserted between business-type resolution and step 6.
// ============================================================

export function buildNameConfirmStep(lang: ProspectLanguage, name: string): { body: string; buttons: InteractiveButton[] } {
  if (lang === 'ta') {
    return {
      body: `உங்கள் பெயர் "${name}" என்று இருக்கிறது — சரியா?`,
      buttons: [
        { id: 'PF:NAME:yes', title: 'ஆம், நான்தான்' },
        { id: 'PF:NAME:change', title: 'மாற்ற' },
      ],
    }
  }
  return {
    body: `We have your name as "${name}" — is that right?`,
    buttons: [
      { id: 'PF:NAME:yes', title: "Yes, that's me" },
      { id: 'PF:NAME:change', title: 'Change' },
    ],
  }
}

export function parseNameConfirmChoice(id: string | null | undefined): 'yes' | 'change' | null {
  if (!id || !id.startsWith('PF:NAME:')) return null
  const value = id.slice('PF:NAME:'.length)
  return value === 'yes' || value === 'change' ? value : null
}

export function buildNameOtherPrompt(lang: ProspectLanguage): string {
  if (lang === 'ta') return 'சரி — உங்கள் பெயரை தட்டச்சு செய்யவும்.'
  return 'No problem — what should we call you?'
}

export function buildBusinessNamePrompt(lang: ProspectLanguage): string {
  if (lang === 'ta') return 'உங்கள் கடை/தொழிலின் பெயர் என்ன?'
  return "What's the name of your shop or business?"
}

export function buildAreaPrompt(lang: ProspectLanguage): string {
  if (lang === 'ta') return 'நீங்கள் எந்த பகுதி/நகரத்தில் இருக்கிறீர்கள்?'
  return 'Which area or city are you in?'
}

/** Prefix prepended to a question when re-asking it once after an
 *  unrelated reply (e.g. "menu" typed instead of an actual answer). */
export function buildReaskPrefix(lang: ProspectLanguage): string {
  if (lang === 'ta') return 'மன்னிக்கவும், எனக்கு அது புரியவில்லை. '
  return "Sorry, I didn't quite catch that. "
}

/** Blank, or the MENU keyword — the one case this flow has actually
 *  seen free text get misread as (STOP/START are excluded upstream,
 *  before handleProspectFreeText ever runs). Used to re-ask a
 *  mandatory-details question once instead of saving it as the
 *  literal answer. */
export function isUnrelatedFreeText(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return true
  return MENU_KEYWORD_RE.test(trimmed)
}

// ============================================================
// Step 6: demo or talk.
// ============================================================

export function buildDemoOrTalkStep(lang: ProspectLanguage): { body: string; buttons: InteractiveButton[] } {
  if (lang === 'ta') {
    return {
      body: 'இதை செயலில் பார்க்க விரும்புகிறீர்களா?',
      buttons: [
        { id: 'PF:STEP6:demo', title: 'டெமோ பார்க்க' },
        { id: 'PF:STEP6:talk', title: 'பேச விரும்புகிறேன்' },
      ],
    }
  }
  return {
    body: 'Want to see it in action?',
    buttons: [
      { id: 'PF:STEP6:demo', title: 'See a demo' },
      { id: 'PF:STEP6:talk', title: 'Talk to us' },
    ],
  }
}

// ============================================================
// Step 7: catalog intro line (plain text, sent right before the
// catalog module's own main menu).
// ============================================================

export function buildCatalogIntroLine(lang: ProspectLanguage): string {
  if (lang === 'ta') return 'இப்போது நீங்கள்தான் கஸ்டமர் — அதேபோல் தட்டுங்கள்! 👇'
  return 'You are the customer now — tap like one! 👇'
}

// ============================================================
// Step 8: post-catalog-action CTA.
// ============================================================

export function buildPostCatalogStep(lang: ProspectLanguage): { body: string; buttons: InteractiveButton[] } {
  if (lang === 'ta') {
    return {
      body: 'பிடித்திருக்கிறதா? அடுத்த கட்டத்திற்கு செல்லலாம்.',
      buttons: [
        { id: 'PF:STEP8:book', title: 'அழைப்பு பதிவு' },
        { id: 'PF:STEP8:pricing', title: 'விலை பார்க்க' },
        { id: 'PF:STEP8:talk', title: 'பேச விரும்புகிறேன்' },
      ],
    }
  }
  return {
    body: "Like what you see? Let's take the next step.",
    buttons: [
      { id: 'PF:STEP8:book', title: 'Book a call' },
      { id: 'PF:STEP8:pricing', title: 'See pricing' },
      { id: 'PF:STEP8:talk', title: 'Talk to us' },
    ],
  }
}

export type PostCatalogChoice = 'book' | 'pricing' | 'talk'

export function parsePostCatalogChoice(id: string | null | undefined): PostCatalogChoice | null {
  if (!id || !id.startsWith('PF:STEP8:')) return null
  const value = id.slice('PF:STEP8:'.length)
  return value === 'book' || value === 'pricing' || value === 'talk' ? value : null
}

export type DemoOrTalkChoice = 'demo' | 'talk'

export function parseDemoOrTalkChoice(id: string | null | undefined): DemoOrTalkChoice | null {
  if (!id || !id.startsWith('PF:STEP6:')) return null
  const value = id.slice('PF:STEP6:'.length)
  return value === 'demo' || value === 'talk' ? value : null
}

// ============================================================
// Terminal confirmation replies.
// ============================================================

export function buildTalkToUsReply(lang: ProspectLanguage): string {
  if (lang === 'ta') return 'அருமை — எங்கள் குழு விரைவில் உங்களைத் தொடர்பு கொள்ளும். 🙂'
  return 'Great — our team will reach out to you shortly. 🙂'
}

export function buildBookCallReply(lang: ProspectLanguage): string {
  if (lang === 'ta') return 'நன்றி! உங்களை அழைத்து நேரத்தை பதிவு செய்வோம்.'
  return "Thanks! We'll call you shortly to book a time."
}

export function buildPricingReply(lang: ProspectLanguage): string {
  if (lang === 'ta') return 'நன்றி! எங்கள் குழு விரைவில் விலை விவரங்களை அனுப்பும்.'
  return "Thanks! Our team will share pricing with you shortly."
}

export const START_KEYWORD_RE = /^start$/i
