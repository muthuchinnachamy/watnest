import type { SupabaseClient } from '@supabase/supabase-js'
import { engineSendText } from '@/lib/automations/meta-send'
import { recordOptIn, type ConsentSource } from './consent'
import { detectReplyLanguage } from './consent-webhook'
import { STANDEE_SMALL_PRINT } from './qr-optin'
import { DEFAULT_COUPON_PREFIX, DEFAULT_QR_NO_OFFER_REPLY, type QrReplyTexts } from './consent-settings'
import { isCouponExpired, formatValidTill } from './contact-coupons'
import { formatOffer, type WelcomeOfferType } from '@/lib/business/offers'
import type { OptInStatus } from '@/types'

/**
 * Finds an existing tag by exact name for this account, or creates
 * one. `tags` has no unique constraint on (user_id, name) — unlike
 * automations/engine.ts's add_tag step, which assumes a pre-configured
 * tag_id, QR sources are dynamic (counter/bill/.../custom), so there's
 * no tag_id to assume; this is the one place that has to resolve a
 * tag by name instead.
 */
async function findOrCreateTag(
  db: SupabaseClient,
  userId: string,
  businessId: string,
  name: string,
): Promise<string> {
  const { data: existing } = await db
    .from('tags')
    .select('id')
    .eq('user_id', userId)
    .eq('name', name)
    .maybeSingle()

  if (existing?.id) return existing.id as string

  const { data: created, error } = await db
    .from('tags')
    .insert({ user_id: userId, business_id: businessId, name, color: '#f59e0b' })
    .select('id')
    .single()

  if (error || !created) {
    throw new Error(`findOrCreateTag: failed to create tag "${name}": ${error?.message}`)
  }
  return created.id as string
}

export function generateWelcomeCode(): string {
  return String(Math.floor(1000 + Math.random() * 9000))
}

export function computeExpiresAt(validityDays: number | null, now: Date): string | null {
  if (!validityDays) return null
  const expires = new Date(now)
  expires.setDate(expires.getDate() + validityDays)
  return expires.toISOString()
}

export interface CouponResult {
  code: string
  amount: number
  type: WelcomeOfferType
  expiresAt: string | null
}

type CouponRow = { code: string; amount: number; type: WelcomeOfferType | null; expires_at: string | null }

const COUPON_ROW_SELECT = 'code, amount, type, expires_at'

function rowToResult(row: CouponRow): CouponResult {
  return { code: row.code, amount: row.amount, type: row.type ?? 'amount_off', expiresAt: row.expires_at }
}

/** The contact's most recent coupon, or null if they've never had
 *  one. contact_coupons has no uniqueness on contact_id (migration
 *  030 dropped it) — a contact can accumulate history rows, so
 *  "current" always means "latest by created_at", never "the only
 *  row". */
async function getLatestCoupon(db: SupabaseClient, contactId: string): Promise<CouponRow | null> {
  const { data } = await db
    .from('contact_coupons')
    .select(COUPON_ROW_SELECT)
    .eq('contact_id', contactId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return (data as CouponRow | null) ?? null
}

/**
 * Gets the contact's current coupon (a rescan of any standee must
 * show the SAME code, never mint a new one) or creates it on first
 * opt-in. `source` is only recorded on creation — it doesn't change
 * on a later scan from a different standee.
 *
 * Validity (M1-3 minimal slice): a rescan of an EXPIRED coupon INSERTs
 * a brand new row with a new code — the expired row is left exactly
 * as-is (history, visible as "Expired" in /redeem), never overwritten
 * — a rescan of a still-active one returns the same code unchanged.
 */
export async function getOrCreateCoupon(
  db: SupabaseClient,
  userId: string,
  businessId: string,
  contactId: string,
  source: string,
  amount: number,
  type: WelcomeOfferType,
  validityDays: number | null,
  now: Date,
): Promise<CouponResult> {
  const existing = await getLatestCoupon(db, contactId)

  if (existing && !isCouponExpired(existing.expires_at, now)) {
    return rowToResult(existing)
  }

  const code = generateWelcomeCode()
  const expiresAt = computeExpiresAt(validityDays, now)
  const { data: created, error } = await db
    .from('contact_coupons')
    .insert({ user_id: userId, business_id: businessId, contact_id: contactId, source, code, amount, type, expires_at: expiresAt })
    .select(COUPON_ROW_SELECT)
    .single()
  if (created) return rowToResult(created as CouponRow)

  // Unexpected insert failure — fall back to whatever's latest rather
  // than failing the reply outright.
  const fallback = await getLatestCoupon(db, contactId)
  if (fallback && !isCouponExpired(fallback.expires_at, now)) return rowToResult(fallback)

  throw new Error(`getOrCreateCoupon: failed to create coupon: ${error?.message}`)
}

export interface HandleQrOptInArgs {
  /** Used for the consent-event RPC and tag writes only — the actual
   *  send goes through engineSendText's own service-role client. */
  db: SupabaseClient
  userId: string
  businessId: string
  contactId: string
  conversationId: string
  /** The contact's opt_in_status BEFORE this message — the caller
   *  already has it from the earlier findOrCreateContact lookup, so
   *  this never re-queries. */
  currentOptInStatus: OptInStatus
  source: string
  messageText: string
  businessName: string
  qrReplies: QrReplyTexts
  /** Per-account coupon amount (consent_settings.welcome_offer_value)
   *  — substituted into qrReplies' {amount} placeholder instead of a
   *  hardcoded value. */
  couponAmount: number
  /** consent_settings.coupon_prefix — substituted into qrReplies'
   *  {prefix} placeholder. Defaults to the pre-M1-4 hardcoded
   *  "WELCOME" so an account that hasn't set one sees identical text. */
  couponPrefix?: string
  /** consent_settings.welcome_offer_enabled — when explicitly false,
   *  no coupon is created or mentioned; the contact still opts in and
   *  gets tagged normally, just with a plain thank-you reply. Defaults
   *  true (every call site before M1-4 had the welcome coupon always on). */
  welcomeOfferEnabled?: boolean
  /** consent_settings.welcome_offer_type — fills qrReplies' {offer}
   *  placeholder via formatOffer(). Defaults to 'amount_off', matching
   *  the pre-M1-4 hardcoded "₹" wording. */
  couponType?: WelcomeOfferType
  /** consent_settings.coupon_validity_days — null (default) means the
   *  coupon never expires and no "Valid till" suffix is appended. */
  couponValidityDays?: number | null
  /** The consent event's top-level `source` (src/lib/contacts/consent.ts's
   *  CONSENT_SOURCES) — 'qr' for a tag the receiving business actually
   *  owns, 'keyword' for an unrecognized/absent tag (the webhook's
   *  qr_tag ownership check — src/lib/contacts/qr-tag-routing.ts —
   *  decides which). Defaults to 'qr' for backward compatibility with
   *  every pre-existing call site. */
  consentSource?: ConsentSource
  rawMessageId?: string
  now?: Date
}

/**
 * Handles a QR standee opt-in ("OFFERS #<source>"). Mirrors
 * consent-webhook.ts's handleConsentKeywordMessage shape, but is kept
 * in its own module — this is a regex+capture match against a dynamic
 * source, not T3's fixed-list exact match, and has its own tag/
 * welcome-code side effects that don't belong on the STOP/START path.
 *
 * Scope note: the <prefix>-<code> is persisted (contact_coupons) and
 * can be looked up by code/phone (src/lib/contacts/contact-coupons.ts,
 * used by /redeem) — but there is still no "mark redeemed" mutation
 * for it; that full redemption flow is M1-3's job, postponed.
 */
export async function handleQrOptInMessage(args: HandleQrOptInArgs): Promise<void> {
  const {
    db,
    userId,
    businessId,
    contactId,
    conversationId,
    currentOptInStatus,
    source,
    messageText,
    businessName,
    qrReplies,
    couponAmount,
    couponPrefix = DEFAULT_COUPON_PREFIX,
    welcomeOfferEnabled = true,
    couponType = 'amount_off',
    couponValidityDays = null,
    consentSource = 'qr',
    rawMessageId,
    now = new Date(),
  } = args

  const lang = detectReplyLanguage(messageText)

  const appendValidity = (text: string, expiresAt: string | null): string => {
    if (!expiresAt) return text
    const date = formatValidTill(expiresAt, lang)
    return lang === 'ta' ? `${text} ${date} வரை செல்லுபடியாகும்.` : `${text} Valid till ${date}.`
  }

  if (currentOptInStatus === 'yes') {
    if (!welcomeOfferEnabled) {
      const text = (lang === 'ta' ? DEFAULT_QR_NO_OFFER_REPLY.ta : DEFAULT_QR_NO_OFFER_REPLY.en).replace(
        '{shop}',
        businessName,
      )
      try {
        await engineSendText({ userId, conversationId, contactId, text })
      } catch (err) {
        console.error('[qr-optin] no-offer reply failed:', err instanceof Error ? err.message : err)
      }
      return
    }

    const coupon = await getOrCreateCoupon(db, userId, businessId, contactId, source, couponAmount, couponType, couponValidityDays, now)
    const template = lang === 'ta' ? qrReplies.qrAlreadySubscribedTa : qrReplies.qrAlreadySubscribedEn
    const text = appendValidity(
      template
        .replace('{prefix}', couponPrefix)
        .replace('{code}', coupon.code)
        .replace('{offer}', formatOffer(coupon.type, coupon.amount)),
      coupon.expiresAt,
    )
    try {
      await engineSendText({ userId, conversationId, contactId, text })
    } catch (err) {
      console.error(
        '[qr-optin] already-subscribed reply failed:',
        err instanceof Error ? err.message : err,
      )
    }
    return
  }

  await recordOptIn(db, {
    contactId,
    source: consentSource,
    channel: source,
    consentText: `${messageText} — ${STANDEE_SMALL_PRINT}`,
    rawMessageId,
  })

  try {
    const tagId = await findOrCreateTag(db, userId, businessId, `optin:${source}`)
    await db
      .from('contact_tags')
      .upsert(
        { contact_id: contactId, tag_id: tagId },
        { onConflict: 'contact_id,tag_id', ignoreDuplicates: true },
      )
  } catch (err) {
    // Tagging is a convenience for later segmentation, not the
    // consent record itself — don't let it block the welcome send.
    console.error('[qr-optin] tagging failed:', err instanceof Error ? err.message : err)
  }

  if (!welcomeOfferEnabled) {
    const text = (lang === 'ta' ? DEFAULT_QR_NO_OFFER_REPLY.ta : DEFAULT_QR_NO_OFFER_REPLY.en).replace(
      '{shop}',
      businessName,
    )
    try {
      await engineSendText({ userId, conversationId, contactId, text })
    } catch (err) {
      console.error('[qr-optin] no-offer reply failed:', err instanceof Error ? err.message : err)
    }
    return
  }

  const coupon = await getOrCreateCoupon(db, userId, businessId, contactId, source, couponAmount, couponType, couponValidityDays, now)
  const template = lang === 'ta' ? qrReplies.qrWelcomeTa : qrReplies.qrWelcomeEn
  const text = appendValidity(
    template
      .replace('{shop}', businessName)
      .replace('{prefix}', couponPrefix)
      .replace('{code}', coupon.code)
      .replace('{offer}', formatOffer(coupon.type, coupon.amount)),
    coupon.expiresAt,
  )

  try {
    await engineSendText({ userId, conversationId, contactId, text })
  } catch (err) {
    console.error('[qr-optin] welcome send failed:', err instanceof Error ? err.message : err)
  }
}
