/**
 * EN/TA copy + message builders for the WhatsApp product catalog demo
 * (docs/phase0/DEMO_CATALOG_FLOW.md). Every builder here returns plain
 * data (body text / buttons / rows) shaped for meta-api.ts's
 * sendInteractiveButtons / sendInteractiveList, which themselves
 * enforce INTERACTIVE_LIMITS at send time — the length checks in this
 * file's test exist so a bad string is caught before it ever reaches
 * a live conversation.
 */
import type { InteractiveButton, InteractiveListSection } from '@/lib/whatsapp/meta-api'

export type CatalogLanguage = 'en' | 'ta'

export interface CategoryRow {
  key: string
  name_en: string
  name_ta: string
}

export interface ProductCard {
  id: string
  name_en: string
  name_ta: string
  mrp: number
  offer_price: number
  colours: string | null
  image_url: string | null
}

// ============================================================
// Step 1: language picker
// ============================================================

export const LANGUAGE_PROMPT = {
  body: 'Please choose your language / மொழியைத் தேர்ந்தெடுக்கவும்',
  buttons: [
    { id: 'CAT:LANG:en', title: 'English' },
    { id: 'CAT:LANG:ta', title: 'தமிழ்' },
  ] satisfies InteractiveButton[],
}

// ============================================================
// Step 2: main menu
// ============================================================

/** Rows that aren't backed by product_categories — "Today's Offers",
 *  "Visit our shop", "Talk to shop". */
const PSEUDO_CATEGORY_ROWS: Array<{ key: string; title_en: string; title_ta: string }> = [
  { key: 'offers', title_en: "Today's Offers", title_ta: 'இன்றைய சலுகைகள்' },
  { key: 'visit', title_en: 'Visit our shop', title_ta: 'கடைக்கு வருக' },
  { key: 'talk', title_en: 'Talk to shop', title_ta: 'கடையுடன் பேச' },
]

/** Only "New Arrivals" has demo copy for a row description. */
const CATEGORY_DESCRIPTIONS: Record<string, { en: string; ta: string }> = {
  new: { en: 'Latest collection this week', ta: 'இந்த வார புதிய கலெக்ஷன்' },
}

export function buildMainMenu(
  lang: CatalogLanguage,
  businessName: string,
  categories: CategoryRow[],
): { body: string; buttonLabel: string; sections: InteractiveListSection[] } {
  const body =
    lang === 'ta'
      ? `${businessName}-க்கு வரவேற்கிறோம் 👗 இன்று என்ன பார்க்க விரும்புகிறீர்கள்?`
      : `Welcome to ${businessName} 👗 What would you like to see today?`
  const buttonLabel = lang === 'ta' ? 'பார்க்க' : 'View options'

  const rows = [
    ...categories.map((c) => {
      const desc = CATEGORY_DESCRIPTIONS[c.key]
      return {
        id: `CAT:CAT:${c.key}`,
        title: lang === 'ta' ? c.name_ta : c.name_en,
        description: desc ? (lang === 'ta' ? desc.ta : desc.en) : undefined,
      }
    }),
    ...PSEUDO_CATEGORY_ROWS.map((r) => ({
      id: `CAT:CAT:${r.key}`,
      title: lang === 'ta' ? r.title_ta : r.title_en,
    })),
  ]

  return { body, buttonLabel, sections: [{ rows }] }
}

// ============================================================
// Step 3: product cards
// ============================================================

export function discountPct(mrp: number, offerPrice: number): number {
  if (mrp <= 0) return 0
  return Math.round(((mrp - offerPrice) / mrp) * 100)
}

export function buildProductCaption(lang: CatalogLanguage, product: ProductCard): string {
  const pct = discountPct(product.mrp, product.offer_price)
  const colours = product.colours || (lang === 'ta' ? '-' : '-')
  if (lang === 'ta') {
    return `*${product.name_ta}*\nMRP ~₹${product.mrp}~ → *சலுகை ₹${product.offer_price}* (${pct}% தள்ளுபடி)\nநிறங்கள்: ${colours}`
  }
  return `*${product.name_en}*\nMRP ~₹${product.mrp}~ → *Offer ₹${product.offer_price}* (${pct}% off)\nColours: ${colours}`
}

export function buildProductButtons(lang: CatalogLanguage, productId: string): InteractiveButton[] {
  if (lang === 'ta') {
    return [
      { id: `CAT:ACT:interested:${productId}`, title: '❤️ விருப்பம்' },
      { id: `CAT:ACT:details:${productId}`, title: 'விவரம் வேண்டும்' },
      { id: `CAT:ACT:visit:${productId}`, title: 'கடைக்கு வர' },
    ]
  }
  return [
    { id: `CAT:ACT:interested:${productId}`, title: '❤️ Interested' },
    { id: `CAT:ACT:details:${productId}`, title: 'Ask details' },
    { id: `CAT:ACT:visit:${productId}`, title: 'Visit shop' },
  ]
}

export function buildSeeMoreButton(
  lang: CatalogLanguage,
  categoryKey: string,
  nextOffset: number,
): { body: string; buttons: InteractiveButton[] } {
  return {
    body: lang === 'ta' ? 'மேலும் பொருட்கள் பார்க்க விரும்புகிறீர்களா?' : 'Want to see more items?',
    buttons: [{ id: `CAT:MORE:${categoryKey}:${nextOffset}`, title: lang === 'ta' ? 'மேலும் பார்க்க' : 'See more' }],
  }
}

// ============================================================
// Step 4: actions
// ============================================================

export function buildInterestedReply(
  lang: CatalogLanguage,
  productName: string,
  code: string,
  validTillSuffix: string,
): string {
  if (lang === 'ta') {
    return `அருமையான தேர்வு! ❤️ ${productName} உங்களுக்காக குறித்துக்கொண்டோம். கவுண்டரில் *${code}* காட்டி சலுகை பெறுங்கள்.${validTillSuffix}`
  }
  return `Great choice! ❤️ We've noted your interest in ${productName}. Show code *${code}* at the counter for your offer.${validTillSuffix}`
}

export function buildInterestedButtons(lang: CatalogLanguage, productId: string): InteractiveButton[] {
  if (lang === 'ta') {
    return [
      { id: `CAT:ACT:hold:${productId}`, title: 'எனக்காக வை' },
      { id: 'CAT:MENU', title: 'மெனு' },
    ]
  }
  return [
    { id: `CAT:ACT:hold:${productId}`, title: 'Hold for me' },
    { id: 'CAT:MENU', title: 'Main menu' },
  ]
}

export function buildHoldReply(lang: CatalogLanguage, productName: string): string {
  if (lang === 'ta') return `சரி ✅ ${productName} உங்களுக்காக 24 மணி நேரம் வைத்திருப்போம்.`
  return `Done ✅ We'll keep ${productName} aside for you for 24 hours.`
}

export function buildAskDetailsReply(lang: CatalogLanguage): string {
  if (lang === 'ta') {
    return 'நிச்சயமாக! உங்கள் கேள்வியை டைப் செய்யுங்கள் (சைஸ், நிறம், ஸ்டாக்). கடை நேரத்தில் 10 நிமிடத்தில் பதில் அளிப்போம்.'
  }
  return 'Sure! Type your question (size, colour, stock). Our team will reply within 10 minutes during shop hours.'
}

export function buildVisitShopText(lang: CatalogLanguage): string {
  if (lang === 'ta') return 'காலை 10 முதல் இரவு 9 வரை, எல்லா நாட்களும். விரைவில் சந்திப்போம்! 🙏'
  return 'Open 10 AM – 9 PM, all days. See you soon! 🙏'
}

export function buildTalkToShopReply(lang: CatalogLanguage): string {
  if (lang === 'ta') return 'எங்கள் குழுவுடன் இணைக்கிறோம் 🙂'
  return 'Connecting you to our team 🙂'
}

export const MENU_KEYWORD_RE = /^(menu|மெனு)$/i
