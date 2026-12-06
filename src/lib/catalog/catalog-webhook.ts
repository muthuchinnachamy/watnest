/**
 * Dispatcher for the WhatsApp product catalog demo
 * (docs/phase0/DEMO_CATALOG_FLOW.md). A dedicated module rather than
 * a flow built on src/lib/flows/* — that engine's node graph has no
 * image/location node types and no way to branch on a dynamic DB row
 * (a product id isn't a node_key), both load-bearing here.
 *
 * Reply ids we send carry their own routing, colon-delimited like the
 * existing broadcast button payloads ("BTN:action:id" in
 * src/lib/broadcasts/button-actions.ts):
 *   CAT:LANG:<en|ta>
 *   CAT:MENU
 *   CAT:CAT:<categoryKey|offers|visit|talk>
 *   CAT:MORE:<categoryKey>:<offset>
 *   CAT:ACT:<interested|details|visit|hold>:<productId>
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { OptInStatus } from '@/types'
import {
  engineSendText,
  engineSendInteractiveButtons,
  engineSendInteractiveList,
  engineSendLocation,
} from '@/lib/automations/meta-send'
import { resolveBusinessName } from '@/lib/contacts/consent-settings'
import { formatValidTill } from '@/lib/contacts/contact-coupons'
import {
  getCategories,
  getProductsByCategory,
  getTopOfferProducts,
  getProductById,
  getBusinessLocation,
  setContactLanguage,
  pauseBotForContact,
  isBotPaused,
  createEnquiry,
  issueOrReuseCoupon,
  PAGE_SIZE,
} from './catalog-data'
import {
  LANGUAGE_PROMPT,
  buildMainMenu,
  buildProductCaption,
  buildProductButtons,
  buildSeeMoreButton,
  buildInterestedReply,
  buildInterestedButtons,
  buildHoldReply,
  buildAskDetailsReply,
  buildVisitShopText,
  buildTalkToShopReply,
  MENU_KEYWORD_RE,
  type CatalogLanguage,
} from './catalog-copy'

const ASK_DETAILS_PAUSE_HOURS = 2
const TALK_TO_SHOP_PAUSE_HOURS = 2

export interface CatalogContact {
  opt_in_status: OptInStatus
  language: CatalogLanguage | null
  bot_paused_until: string | null
  name?: string | null
}

export interface CatalogDispatchArgs {
  db: SupabaseClient
  userId: string
  businessId: string
  contactId: string
  conversationId: string
  contact: CatalogContact
  now?: Date
}

/** The "first catalog action" set the Watnest lead pipeline cares
 *  about (STATUS.md pending item 1) — deliberately excludes 'hold',
 *  which is a secondary action off of an existing 'interested' tap,
 *  not a first touch. */
export type CatalogLeadTriggerAction = 'interested' | 'ask_details' | 'visit_shop' | 'talk_to_shop'

export interface CatalogResult {
  handled: boolean
  /** Set only when this dispatch performed one of the four actions
   *  above — undefined for language/menu/browse steps and for 'hold'. */
  action?: CatalogLeadTriggerAction
}

function isBlocked(contact: CatalogContact, now: Date): boolean {
  // "Opted-out (STOP) contacts get nothing" + "any message while the
  // bot is paused goes to the inbox only" — both mean: don't send.
  return contact.opt_in_status === 'no' || isBotPaused(contact.bot_paused_until, now)
}

async function sendLanguagePrompt(args: CatalogDispatchArgs): Promise<void> {
  await engineSendInteractiveButtons({
    userId: args.userId,
    conversationId: args.conversationId,
    contactId: args.contactId,
    bodyText: LANGUAGE_PROMPT.body,
    buttons: LANGUAGE_PROMPT.buttons,
  })
}

async function sendMainMenu(args: CatalogDispatchArgs, lang: CatalogLanguage): Promise<void> {
  const [categories, businessName] = await Promise.all([
    getCategories(args.db, args.businessId),
    resolveBusinessName(args.db, { business_id: args.businessId }),
  ])
  const menu = buildMainMenu(lang, businessName, categories)
  await engineSendInteractiveList({
    userId: args.userId,
    conversationId: args.conversationId,
    contactId: args.contactId,
    bodyText: menu.body,
    buttonLabel: menu.buttonLabel,
    sections: menu.sections,
  })
}

/** Step 1 (if language not chosen yet) or Step 2 (if it is) — the
 *  common "enter the catalog" entrypoint, used both by the explicit
 *  MENU keyword and by the demo-video continuation. */
async function enterCatalog(args: CatalogDispatchArgs): Promise<CatalogResult> {
  const now = args.now ?? new Date()
  if (isBlocked(args.contact, now)) return { handled: false }

  if (args.contact.language === 'en' || args.contact.language === 'ta') {
    await sendMainMenu(args, args.contact.language)
  } else {
    await sendLanguagePrompt(args)
  }
  return { handled: true }
}

/** Forces Step 1/2 regardless of trigger text — used right after the
 *  demo video on first contact, per the flow doc's "then continue to
 *  Step 1". */
export async function startCatalogFlow(args: CatalogDispatchArgs): Promise<CatalogResult> {
  return enterCatalog(args)
}

export interface HandleCatalogTextArgs extends CatalogDispatchArgs {
  text: string
}

/** "MENU" / "மெனு" typed at any time -> Step 1/2. Returns
 *  handled:false for every other free-text message so the caller
 *  falls through unchanged. */
export async function handleCatalogText(args: HandleCatalogTextArgs): Promise<CatalogResult> {
  if (!MENU_KEYWORD_RE.test(args.text.trim())) return { handled: false }
  return enterCatalog(args)
}

async function sendCategoryProducts(
  args: CatalogDispatchArgs,
  categoryKey: string,
  lang: CatalogLanguage,
  offset: number,
): Promise<void> {
  const { products, hasMore } =
    categoryKey === 'offers'
      ? { products: await getTopOfferProducts(args.db, args.businessId, PAGE_SIZE), hasMore: false }
      : await getProductsByCategory(args.db, args.businessId, categoryKey, offset)

  if (products.length === 0) {
    await engineSendText({
      userId: args.userId,
      conversationId: args.conversationId,
      contactId: args.contactId,
      text: lang === 'ta' ? 'இப்போது இந்த பிரிவில் பொருட்கள் இல்லை.' : 'No items in this category right now.',
    })
    return
  }

  for (const product of products) {
    // One message — photo + caption + buttons together — instead of a
    // separate image send followed by a buttons send. Meta can deliver
    // a plain image message slower than a lightweight interactive one
    // sent right after it (the image needs fetching/transcoding
    // first), so two separate sends could visibly arrive out of order
    // on the customer's phone even though they were submitted in order.
    await engineSendInteractiveButtons({
      userId: args.userId,
      conversationId: args.conversationId,
      contactId: args.contactId,
      bodyText: buildProductCaption(lang, product),
      buttons: buildProductButtons(lang, product.id),
      headerImageUrl: product.image_url ?? undefined,
    })
  }

  if (hasMore) {
    const more = buildSeeMoreButton(lang, categoryKey, offset + PAGE_SIZE)
    await engineSendInteractiveButtons({
      userId: args.userId,
      conversationId: args.conversationId,
      contactId: args.contactId,
      bodyText: more.body,
      buttons: more.buttons,
    })
  }
}

async function handleVisitShop(args: CatalogDispatchArgs, lang: CatalogLanguage, productId: string | null): Promise<void> {
  await createEnquiry(args.db, {
    businessId: args.businessId,
    contactId: args.contactId,
    productId,
    action: 'visit_shop',
    language: lang,
  })

  const loc = await getBusinessLocation(args.db, args.businessId)
  if (loc.latitude != null && loc.longitude != null) {
    await engineSendLocation({
      userId: args.userId,
      conversationId: args.conversationId,
      contactId: args.contactId,
      latitude: loc.latitude,
      longitude: loc.longitude,
      name: loc.name,
      address: loc.address ?? undefined,
    })
  } else {
    console.warn('[catalog] business has no latitude/longitude set — skipping location message', args.businessId)
  }

  await engineSendText({
    userId: args.userId,
    conversationId: args.conversationId,
    contactId: args.contactId,
    text: buildVisitShopText(lang),
  })
}

async function handleTalkToShop(args: CatalogDispatchArgs, lang: CatalogLanguage): Promise<void> {
  await createEnquiry(args.db, {
    businessId: args.businessId,
    contactId: args.contactId,
    productId: null,
    action: 'talk_to_shop',
    language: lang,
  })
  await pauseBotForContact(args.db, args.contactId, TALK_TO_SHOP_PAUSE_HOURS, args.now)
  await engineSendText({
    userId: args.userId,
    conversationId: args.conversationId,
    contactId: args.contactId,
    text: buildTalkToShopReply(lang),
  })
}

async function handleProductAction(
  args: CatalogDispatchArgs,
  lang: CatalogLanguage,
  action: 'interested' | 'details' | 'visit' | 'hold',
  productId: string,
  suppressFollowupButtons = false,
): Promise<void> {
  const product = await getProductById(args.db, args.businessId, productId)
  if (!product) {
    await engineSendText({
      userId: args.userId,
      conversationId: args.conversationId,
      contactId: args.contactId,
      text: lang === 'ta' ? 'இந்த பொருள் இப்போது கிடைக்கவில்லை.' : 'Sorry, that item is no longer available.',
    })
    return
  }
  const productName = lang === 'ta' ? product.name_ta : product.name_en

  if (action === 'visit') {
    await handleVisitShop(args, lang, productId)
    return
  }

  if (action === 'hold') {
    await createEnquiry(args.db, {
      businessId: args.businessId,
      contactId: args.contactId,
      productId,
      action: 'hold',
      language: lang,
    })
    await engineSendText({
      userId: args.userId,
      conversationId: args.conversationId,
      contactId: args.contactId,
      text: buildHoldReply(lang, productName),
    })
    return
  }

  if (action === 'details') {
    await createEnquiry(args.db, {
      businessId: args.businessId,
      contactId: args.contactId,
      productId,
      action: 'ask_details',
      language: lang,
      note: productName,
    })
    await pauseBotForContact(args.db, args.contactId, ASK_DETAILS_PAUSE_HOURS, args.now)
    await engineSendText({
      userId: args.userId,
      conversationId: args.conversationId,
      contactId: args.contactId,
      text: buildAskDetailsReply(lang),
    })
    return
  }

  // action === 'interested'
  await createEnquiry(args.db, {
    businessId: args.businessId,
    contactId: args.contactId,
    productId,
    action: 'interested',
    language: lang,
  })
  const coupon = await issueOrReuseCoupon(args.db, args.userId, args.businessId, args.contactId, args.now)
  const validTillSuffix = coupon.expiresAt
    ? lang === 'ta'
      ? ` ${formatValidTill(coupon.expiresAt, lang)} வரை செல்லும்.`
      : ` Valid till ${formatValidTill(coupon.expiresAt, lang)}.`
    : ''
  await engineSendText({
    userId: args.userId,
    conversationId: args.conversationId,
    contactId: args.contactId,
    text: buildInterestedReply(lang, productName, coupon.code, validTillSuffix),
  })
  if (!suppressFollowupButtons) {
    await engineSendInteractiveButtons({
      userId: args.userId,
      conversationId: args.conversationId,
      contactId: args.contactId,
      bodyText: lang === 'ta' ? 'இன்னும் ஏதாவது?' : 'Anything else?',
      buttons: buildInterestedButtons(lang, productId),
    })
  }
}

export interface HandleCatalogReplyArgs extends CatalogDispatchArgs {
  replyId: string
  /** Skips the trailing Hold/Main-menu buttons after an "Interested"
   *  tap. Used by the Watnest prospect flow (lead-capture-webhook.ts)
   *  when its own step-8 CTA buttons are about to follow immediately
   *  after this reply — two interactive messages back to back would
   *  otherwise race for the next tap, the exact bug STATUS.md pending
   *  item 1 was about. */
  suppressFollowupButtons?: boolean
}

/** Handles a tap on a button/list row WE sent (id starts with "CAT:").
 *  Returns handled:false for any other id so the caller falls through
 *  to the Flows engine / automations unchanged. */
export async function handleCatalogReply(args: HandleCatalogReplyArgs): Promise<CatalogResult> {
  if (!args.replyId.startsWith('CAT:')) return { handled: false }

  const now = args.now ?? new Date()
  if (isBlocked(args.contact, now)) return { handled: false }

  const parts = args.replyId.split(':')
  const kind = parts[1]
  const lang: CatalogLanguage = args.contact.language === 'ta' ? 'ta' : 'en'

  if (kind === 'LANG') {
    const chosen: CatalogLanguage = parts[2] === 'ta' ? 'ta' : 'en'
    await setContactLanguage(args.db, args.contactId, chosen)
    await sendMainMenu(args, chosen)
    return { handled: true }
  }

  if (kind === 'MENU') {
    await sendMainMenu(args, lang)
    return { handled: true }
  }

  if (kind === 'CAT') {
    const key = parts[2]
    if (key === 'visit') {
      await handleVisitShop(args, lang, null)
      return { handled: true, action: 'visit_shop' }
    }
    if (key === 'talk') {
      await handleTalkToShop(args, lang)
      return { handled: true, action: 'talk_to_shop' }
    }
    await sendCategoryProducts(args, key, lang, 0)
    return { handled: true }
  }

  if (kind === 'MORE') {
    const key = parts[2]
    const offset = parseInt(parts[3] ?? '0', 10) || 0
    await sendCategoryProducts(args, key, lang, offset)
    return { handled: true }
  }

  if (kind === 'ACT') {
    const action = parts[2] as 'interested' | 'details' | 'visit' | 'hold'
    const productId = parts[3]
    if (!productId || !['interested', 'details', 'visit', 'hold'].includes(action)) {
      return { handled: false }
    }
    await handleProductAction(args, lang, action, productId, args.suppressFollowupButtons)
    const leadAction: CatalogLeadTriggerAction | undefined =
      action === 'interested' ? 'interested' : action === 'details' ? 'ask_details' : action === 'visit' ? 'visit_shop' : undefined
    return { handled: true, action: leadAction }
  }

  return { handled: false }
}
