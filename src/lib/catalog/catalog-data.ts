import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveConsentSettings } from '@/lib/contacts/consent-settings'
import { getOrCreateCoupon, type CouponResult } from '@/lib/contacts/qr-optin-webhook'
import type { CategoryRow, CatalogLanguage, ProductCard } from './catalog-copy'

export async function getCategories(db: SupabaseClient, businessId: string): Promise<CategoryRow[]> {
  const { data } = await db
    .from('product_categories')
    .select('key, name_en, name_ta')
    .eq('business_id', businessId)
    .order('sort_order', { ascending: true })
  return (data as CategoryRow[] | null) ?? []
}

export interface ProductPage {
  products: ProductCard[]
  hasMore: boolean
}

export const PAGE_SIZE = 3

export async function getProductsByCategory(
  db: SupabaseClient,
  businessId: string,
  categoryKey: string,
  offset = 0,
): Promise<ProductPage> {
  const { data } = await db
    .from('products')
    .select('id, name_en, name_ta, mrp, offer_price, colours, image_url')
    .eq('business_id', businessId)
    .eq('category_key', categoryKey)
    .eq('is_active', true)
    .order('sort_order', { ascending: true })
    .range(offset, offset + PAGE_SIZE) // one extra row to detect hasMore

  const rows = (data as ProductCard[] | null) ?? []
  const hasMore = rows.length > PAGE_SIZE
  return { products: rows.slice(0, PAGE_SIZE), hasMore }
}

export async function getTopOfferProducts(
  db: SupabaseClient,
  businessId: string,
  limit = 3,
): Promise<ProductCard[]> {
  const { data } = await db
    .from('products')
    .select('id, name_en, name_ta, mrp, offer_price, colours, image_url')
    .eq('business_id', businessId)
    .eq('is_active', true)

  const rows = (data as ProductCard[] | null) ?? []
  return rows
    .map((p) => ({ p, pct: p.mrp > 0 ? (p.mrp - p.offer_price) / p.mrp : 0 }))
    .sort((a, b) => b.pct - a.pct)
    .slice(0, limit)
    .map((r) => r.p)
}

export async function getProductById(
  db: SupabaseClient,
  businessId: string,
  productId: string,
): Promise<(ProductCard & { name_en: string }) | null> {
  const { data } = await db
    .from('products')
    .select('id, name_en, name_ta, mrp, offer_price, colours, image_url')
    .eq('business_id', businessId)
    .eq('id', productId)
    .maybeSingle()
  return (data as ProductCard | null) ?? null
}

export interface BusinessLocation {
  name: string
  latitude: number | null
  longitude: number | null
  address: string | null
}

export async function getBusinessLocation(db: SupabaseClient, businessId: string): Promise<BusinessLocation> {
  const { data } = await db
    .from('businesses')
    .select('name, latitude, longitude, address')
    .eq('id', businessId)
    .maybeSingle()
  return {
    name: data?.name ?? 'us',
    latitude: data?.latitude ?? null,
    longitude: data?.longitude ?? null,
    address: data?.address ?? null,
  }
}

export async function setContactLanguage(db: SupabaseClient, contactId: string, language: CatalogLanguage): Promise<void> {
  await db.from('contacts').update({ language, updated_at: new Date().toISOString() }).eq('id', contactId)
}

export async function pauseBotForContact(db: SupabaseClient, contactId: string, hours: number, now = new Date()): Promise<void> {
  const until = new Date(now.getTime() + hours * 60 * 60 * 1000)
  await db.from('contacts').update({ bot_paused_until: until.toISOString() }).eq('id', contactId)
}

export function isBotPaused(bot_paused_until: string | null | undefined, now = new Date()): boolean {
  if (!bot_paused_until) return false
  return new Date(bot_paused_until).getTime() > now.getTime()
}

export type EnquiryAction = 'interested' | 'ask_details' | 'visit_shop' | 'hold' | 'talk_to_shop'

export async function createEnquiry(
  db: SupabaseClient,
  args: {
    businessId: string
    contactId: string
    productId: string | null
    action: EnquiryAction
    language: CatalogLanguage
    note?: string
  },
): Promise<void> {
  const { error } = await db.from('product_enquiries').insert({
    business_id: args.businessId,
    contact_id: args.contactId,
    product_id: args.productId,
    action: args.action,
    language: args.language,
    note: args.note ?? null,
  })
  if (error) {
    console.error('[catalog] createEnquiry failed:', error.message)
  }
}

/** Issues (or reuses, if still valid) the contact's welcome coupon
 *  using the business's own consent_settings coupon config — same
 *  logic the QR opt-in flow uses, so "Interested" on the catalog
 *  shows the exact same code a QR scan would have. */
export async function issueOrReuseCoupon(
  db: SupabaseClient,
  userId: string,
  businessId: string,
  contactId: string,
  now = new Date(),
): Promise<CouponResult> {
  const settings = await resolveConsentSettings(db, businessId)
  return getOrCreateCoupon(
    db,
    userId,
    businessId,
    contactId,
    'catalog',
    settings.couponAmount,
    settings.couponType,
    settings.couponValidityDays,
    now,
  )
}
