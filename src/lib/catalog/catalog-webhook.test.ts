import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const engineSendText = vi.fn().mockResolvedValue({ whatsapp_message_id: 'm1' })
const engineSendImage = vi.fn().mockResolvedValue({ whatsapp_message_id: 'm1' })
const engineSendInteractiveButtons = vi.fn().mockResolvedValue({ whatsapp_message_id: 'm1' })
const engineSendInteractiveList = vi.fn().mockResolvedValue({ whatsapp_message_id: 'm1' })
const engineSendLocation = vi.fn().mockResolvedValue({ whatsapp_message_id: 'm1' })

vi.mock('@/lib/automations/meta-send', () => ({
  engineSendText,
  engineSendImage,
  engineSendInteractiveButtons,
  engineSendInteractiveList,
  engineSendLocation,
}))

vi.mock('@/lib/contacts/consent-settings', () => ({
  resolveBusinessName: vi.fn().mockResolvedValue('Sri X Textiles'),
}))

vi.mock('@/lib/contacts/contact-coupons', () => ({
  formatValidTill: vi.fn().mockReturnValue('5 Dec'),
}))

const getCategories = vi.fn().mockResolvedValue([])
const getProductsByCategory = vi.fn()
const getTopOfferProducts = vi.fn()
const getProductById = vi.fn()
const getBusinessLocation = vi.fn().mockResolvedValue({ name: 'Sri X Textiles', latitude: 13.08, longitude: 80.27, address: 'Main Street' })
const setContactLanguage = vi.fn().mockResolvedValue(undefined)
const pauseBotForContact = vi.fn().mockResolvedValue(undefined)
const createEnquiry = vi.fn().mockResolvedValue(undefined)
const issueOrReuseCoupon = vi.fn().mockResolvedValue({ code: '4821', amount: 50, type: 'amount_off', expiresAt: null })

vi.mock('./catalog-data', async () => {
  const actual = await vi.importActual<typeof import('./catalog-data')>('./catalog-data')
  return {
    ...actual,
    getCategories,
    getProductsByCategory,
    getTopOfferProducts,
    getProductById,
    getBusinessLocation,
    setContactLanguage,
    pauseBotForContact,
    createEnquiry,
    issueOrReuseCoupon,
  }
})

const { handleCatalogReply, handleCatalogText, startCatalogFlow } = await import('./catalog-webhook')

const FAKE_DB = {} as SupabaseClient
const PRODUCT = {
  id: 'prod-1',
  name_en: 'Kanchipuram Silk Saree',
  name_ta: 'காஞ்சிபுரம் பட்டுப் புடவை',
  mrp: 4999,
  offer_price: 3999,
  colours: 'Red',
  image_url: 'https://example.com/saree-1.jpg',
}

function baseArgs(overrides: Partial<Parameters<typeof handleCatalogReply>[0]['contact']> = {}) {
  return {
    db: FAKE_DB,
    userId: 'user-1',
    businessId: 'biz-1',
    contactId: 'contact-1',
    conversationId: 'conv-1',
    contact: {
      opt_in_status: 'yes' as const,
      language: 'en' as const,
      bot_paused_until: null,
      ...overrides,
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  getProductById.mockResolvedValue(PRODUCT)
  getBusinessLocation.mockResolvedValue({ name: 'Sri X Textiles', latitude: 13.08, longitude: 80.27, address: 'Main Street' })
  issueOrReuseCoupon.mockResolvedValue({ code: '4821', amount: 50, type: 'amount_off', expiresAt: null })
})

describe('handleCatalogReply — routing', () => {
  it('ignores ids that are not ours', async () => {
    const result = await handleCatalogReply({ ...baseArgs(), replyId: 'BTN:claim_offer:xyz' })
    expect(result.handled).toBe(false)
    expect(engineSendText).not.toHaveBeenCalled()
  })

  it('STOP (opted-out) contacts get nothing', async () => {
    const result = await handleCatalogReply({ ...baseArgs({ opt_in_status: 'no' }), replyId: 'CAT:MENU' })
    expect(result.handled).toBe(false)
    expect(engineSendInteractiveList).not.toHaveBeenCalled()
  })

  it('a paused contact gets nothing until the pause expires', async () => {
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    const result = await handleCatalogReply({ ...baseArgs({ bot_paused_until: future }), replyId: 'CAT:MENU' })
    expect(result.handled).toBe(false)
    expect(engineSendInteractiveList).not.toHaveBeenCalled()
  })

  it('resumes automatically once the pause window has passed', async () => {
    const past = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    const result = await handleCatalogReply({ ...baseArgs({ bot_paused_until: past }), replyId: 'CAT:MENU' })
    expect(result.handled).toBe(true)
    expect(engineSendInteractiveList).toHaveBeenCalledTimes(1)
  })
})

describe('language selection (Step 1)', () => {
  it('persists the chosen language on the contact and sends the main menu', async () => {
    const result = await handleCatalogReply({ ...baseArgs({ language: null }), replyId: 'CAT:LANG:ta' })
    expect(result.handled).toBe(true)
    expect(setContactLanguage).toHaveBeenCalledWith(FAKE_DB, 'contact-1', 'ta')
    expect(engineSendInteractiveList).toHaveBeenCalledTimes(1)
  })
})

describe('category -> product cards (Step 3)', () => {
  beforeEach(() => {
    getProductsByCategory.mockResolvedValue({ products: [PRODUCT], hasMore: false })
    getTopOfferProducts.mockResolvedValue([PRODUCT])
  })

  it('sends one combined image+caption+buttons message per product (not a separate image send)', async () => {
    await handleCatalogReply({ ...baseArgs(), replyId: 'CAT:CAT:sarees' })
    expect(getProductsByCategory).toHaveBeenCalledWith(FAKE_DB, 'biz-1', 'sarees', 0)
    expect(engineSendImage).not.toHaveBeenCalled()
    expect(engineSendInteractiveButtons).toHaveBeenCalledTimes(1)
    expect(engineSendInteractiveButtons).toHaveBeenCalledWith(
      expect.objectContaining({ headerImageUrl: PRODUCT.image_url, bodyText: expect.stringContaining(PRODUCT.name_en) }),
    )
  })

  it("Today's Offers uses the discount-sorted products, not category lookup", async () => {
    await handleCatalogReply({ ...baseArgs(), replyId: 'CAT:CAT:offers' })
    expect(getTopOfferProducts).toHaveBeenCalledWith(FAKE_DB, 'biz-1', 3)
    expect(getProductsByCategory).not.toHaveBeenCalled()
  })

  it('sends a See more button when more products exist', async () => {
    getProductsByCategory.mockResolvedValue({ products: [PRODUCT], hasMore: true })
    await handleCatalogReply({ ...baseArgs(), replyId: 'CAT:CAT:sarees' })
    expect(engineSendInteractiveButtons).toHaveBeenCalledTimes(2)
  })

  it('CAT:MORE pages with the carried offset', async () => {
    await handleCatalogReply({ ...baseArgs(), replyId: 'CAT:MORE:sarees:3' })
    expect(getProductsByCategory).toHaveBeenCalledWith(FAKE_DB, 'biz-1', 'sarees', 3)
  })
})

describe('product actions -> enquiries (Step 4)', () => {
  it('Interested creates an "interested" enquiry, issues a coupon, and offers Hold/Menu', async () => {
    const result = await handleCatalogReply({ ...baseArgs(), replyId: 'CAT:ACT:interested:prod-1' })
    expect(createEnquiry).toHaveBeenCalledWith(
      FAKE_DB,
      expect.objectContaining({ action: 'interested', productId: 'prod-1', language: 'en' }),
    )
    expect(issueOrReuseCoupon).toHaveBeenCalledWith(FAKE_DB, 'user-1', 'biz-1', 'contact-1', undefined)
    expect(engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining('4821') }))
    expect(engineSendInteractiveButtons).toHaveBeenCalledTimes(1)
    // "Interested" is one of the lead pipeline's four qualifying
    // first-touch actions (STATUS.md pending item 1).
    expect(result.action).toBe('interested')
  })

  it('Hold for me creates a "hold" enquiry but is NOT a lead-pipeline trigger action', async () => {
    const result = await handleCatalogReply({ ...baseArgs(), replyId: 'CAT:ACT:hold:prod-1' })
    expect(createEnquiry).toHaveBeenCalledWith(FAKE_DB, expect.objectContaining({ action: 'hold', productId: 'prod-1' }))
    // Deliberately excluded — it's a secondary action off of an
    // existing "Interested" tap, not a first touch.
    expect(result.action).toBeUndefined()
  })

  it('Ask details creates an "ask_details" enquiry, pauses the bot for 2 hours, and is a lead-pipeline trigger action', async () => {
    const result = await handleCatalogReply({ ...baseArgs(), replyId: 'CAT:ACT:details:prod-1' })
    expect(createEnquiry).toHaveBeenCalledWith(
      FAKE_DB,
      expect.objectContaining({ action: 'ask_details', productId: 'prod-1', note: PRODUCT.name_en }),
    )
    expect(pauseBotForContact).toHaveBeenCalledWith(FAKE_DB, 'contact-1', 2, undefined)
    expect(result.action).toBe('ask_details')
  })

  it('Visit shop (per-product) creates a "visit_shop" enquiry and sends a location', async () => {
    const result = await handleCatalogReply({ ...baseArgs(), replyId: 'CAT:ACT:visit:prod-1' })
    expect(createEnquiry).toHaveBeenCalledWith(FAKE_DB, expect.objectContaining({ action: 'visit_shop', productId: 'prod-1' }))
    expect(engineSendLocation).toHaveBeenCalledTimes(1)
    expect(result.action).toBe('visit_shop')
  })

  it('Visit shop (main menu, no product) still creates a "visit_shop" enquiry with productId null', async () => {
    const result = await handleCatalogReply({ ...baseArgs(), replyId: 'CAT:CAT:visit' })
    expect(createEnquiry).toHaveBeenCalledWith(FAKE_DB, expect.objectContaining({ action: 'visit_shop', productId: null }))
    expect(result.action).toBe('visit_shop')
  })

  it('skips the location message when the business has no lat/long set', async () => {
    getBusinessLocation.mockResolvedValue({ name: 'Sri X Textiles', latitude: null, longitude: null, address: null })
    await handleCatalogReply({ ...baseArgs(), replyId: 'CAT:CAT:visit' })
    expect(engineSendLocation).not.toHaveBeenCalled()
    expect(engineSendText).toHaveBeenCalled()
  })

  it('Talk to shop creates a "talk_to_shop" enquiry and pauses the bot for 2 hours', async () => {
    const result = await handleCatalogReply({ ...baseArgs(), replyId: 'CAT:CAT:talk' })
    expect(createEnquiry).toHaveBeenCalledWith(FAKE_DB, expect.objectContaining({ action: 'talk_to_shop', productId: null }))
    expect(pauseBotForContact).toHaveBeenCalledWith(FAKE_DB, 'contact-1', 2, undefined)
    expect(result.action).toBe('talk_to_shop')
  })

  it('a missing product degrades to a text fallback instead of throwing', async () => {
    getProductById.mockResolvedValue(null)
    const result = await handleCatalogReply({ ...baseArgs(), replyId: 'CAT:ACT:interested:gone' })
    expect(result.handled).toBe(true)
    expect(createEnquiry).not.toHaveBeenCalled()
    expect(engineSendText).toHaveBeenCalledTimes(1)
  })
})

describe('MENU keyword + startCatalogFlow (Step 0/1/2 entry)', () => {
  it('"MENU" typed as free text re-enters the flow', async () => {
    const result = await handleCatalogText({ ...baseArgs(), text: 'menu' })
    expect(result.handled).toBe(true)
    expect(engineSendInteractiveList).toHaveBeenCalledTimes(1)
  })

  it('other free text is left for the caller to handle', async () => {
    const result = await handleCatalogText({ ...baseArgs(), text: 'hello' })
    expect(result.handled).toBe(false)
  })

  it('startCatalogFlow sends the language prompt when none is stored yet', async () => {
    const result = await startCatalogFlow(baseArgs({ language: null }))
    expect(result.handled).toBe(true)
    expect(engineSendInteractiveButtons).toHaveBeenCalledTimes(1)
    expect(engineSendInteractiveList).not.toHaveBeenCalled()
  })

  it('startCatalogFlow jumps straight to the main menu once a language is stored', async () => {
    const result = await startCatalogFlow(baseArgs({ language: 'ta' }))
    expect(result.handled).toBe(true)
    expect(engineSendInteractiveList).toHaveBeenCalledTimes(1)
  })
})

describe('business isolation', () => {
  it('every catalog-data call for this dispatch is scoped to the dispatch businessId', async () => {
    getProductsByCategory.mockResolvedValue({ products: [PRODUCT], hasMore: false })
    await handleCatalogReply({ ...baseArgs(), businessId: 'biz-other', replyId: 'CAT:CAT:sarees' })
    expect(getProductsByCategory).toHaveBeenCalledWith(FAKE_DB, 'biz-other', 'sarees', 0)
    expect(createEnquiry).not.toHaveBeenCalled() // sarees row has no action to enquire about
  })
})
