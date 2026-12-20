import type { SupabaseClient } from '@supabase/supabase-js'
import { DEFAULT_CONSENT_KEYWORDS, type ConsentKeywordConfig } from './consent-keywords'
import type { WelcomeOfferType } from '@/lib/business/offers'

export interface ConsentReplyTexts {
  optOutReplyEn: string
  optOutReplyTa: string
  optInReplyEn: string
  optInReplyTa: string
}

/**
 * Platform defaults for the confirmation sent after a STOP/START
 * keyword. `{shop}` is replaced with the resolved business name
 * (see resolveBusinessName) before sending.
 */
export const DEFAULT_CONSENT_REPLIES: ConsentReplyTexts = {
  optOutReplyEn:
    "You're unsubscribed from {shop} offers. Reply START anytime to subscribe again.",
  optOutReplyTa:
    '{shop} சலுகைகளிலிருந்து நீக்கப்பட்டீர்கள். மீண்டும் பெற START என அனுப்பவும்.',
  optInReplyEn: "Thanks! You're subscribed to {shop} offers.",
  optInReplyTa: 'நன்றி! {shop} சலுகைகளுக்கு குழுசேர்ந்துள்ளீர்கள்.',
}

export interface QrReplyTexts {
  qrWelcomeEn: string
  qrWelcomeTa: string
  qrAlreadySubscribedEn: string
  qrAlreadySubscribedTa: string
}

/**
 * Platform defaults for the QR standee opt-in flow (T4). `{shop}`,
 * `{prefix}` and `{code}` are substituted the same way `{shop}` is in
 * DEFAULT_CONSENT_REPLIES — see src/lib/contacts/qr-optin.ts.
 * `{prefix}` is new (M1-4): it used to be the literal string
 * "WELCOME" baked into this template; it's now consent_settings.
 * coupon_prefix (default DEFAULT_COUPON_PREFIX below), so a shop's
 * configured prefix actually shows up in the code the customer gets.
 *
 * `{offer}` (M1-4 gap-close) replaces what used to be a hardcoded
 * "₹{amount} off" — it's filled in with formatOffer(type, value)
 * (src/lib/business/offers.ts) so a percent_off welcome offer reads
 * "20% off", not "₹20 off". A validity suffix ("Valid till <date>")
 * is appended programmatically after substitution, not baked into
 * these templates — see src/lib/contacts/qr-optin-webhook.ts.
 */
export const DEFAULT_QR_REPLIES: QrReplyTexts = {
  qrWelcomeEn:
    'Thanks for joining {shop} offers! 🎉 Your {offer} code: {prefix}-{code}. Show this at the counter. Reply STOP anytime.',
  qrWelcomeTa:
    '{shop} சலுகைகளில் இணைந்ததற்கு நன்றி! 🎉 உங்கள் {offer} குறியீடு: {prefix}-{code}. கவுண்டரில் இதைக் காண்பிக்கவும். எப்போது வேண்டுமானாலும் STOP எனப் பதிலளிக்கவும்.',
  qrAlreadySubscribedEn: "You're already subscribed 🎉 Your {offer} code: {prefix}-{code}",
  qrAlreadySubscribedTa: 'நீங்கள் ஏற்கெனவே குழுசேர்ந்துள்ளீர்கள் 🎉 உங்கள் {offer} குறியீடு: {prefix}-{code}',
}

/**
 * M1-4: sent instead of DEFAULT_QR_REPLIES.qrWelcome* when the
 * business has turned the welcome offer off (consent_settings.
 * welcome_offer_enabled = false) — opt-in/consent recording and
 * tagging still happen, there is just no coupon to mention.
 */
export const DEFAULT_QR_NO_OFFER_REPLY = {
  en: 'Thanks for joining {shop} offers! 🎉 Reply STOP anytime.',
  ta: '{shop} சலுகைகளில் இணைந்ததற்கு நன்றி! 🎉 எப்போது வேண்டுமானாலும் STOP எனப் பதிலளிக்கவும்.',
}

/** Default pilot-phase coupon amount (₹) when an account hasn't set
 *  its own in consent_settings.welcome_offer_value. */
export const DEFAULT_COUPON_AMOUNT = 50

/** Default coupon prefix — this used to be the literal "WELCOME"
 *  hardcoded into DEFAULT_QR_REPLIES; now it's the fallback for
 *  consent_settings.coupon_prefix so existing messages read identical
 *  until a shop sets its own. */
export const DEFAULT_COUPON_PREFIX = 'WELCOME'

export interface ResolvedConsentSettings {
  keywords: ConsentKeywordConfig
  replies: ConsentReplyTexts
  qrReplies: QrReplyTexts
  /** consent_settings.welcome_offer_enabled — see DEFAULT_QR_NO_OFFER_REPLY. */
  welcomeOfferEnabled: boolean
  couponAmount: number
  couponPrefix: string
  /** consent_settings.welcome_offer_type — defaults to 'amount_off' so
   *  an account that hasn't touched the Offers form keeps reading as
   *  rupees, matching the pre-M1-4 hardcoded behavior. */
  couponType: WelcomeOfferType
  /** consent_settings.coupon_validity_days — null means no expiry. */
  couponValidityDays: number | null
}

interface ConsentSettingsRow {
  opt_out_keywords: string[] | null
  opt_in_keywords: string[] | null
  opt_out_reply_en: string | null
  opt_out_reply_ta: string | null
  opt_in_reply_en: string | null
  opt_in_reply_ta: string | null
  qr_welcome_en: string | null
  qr_welcome_ta: string | null
  qr_already_subscribed_en: string | null
  qr_already_subscribed_ta: string | null
  welcome_offer_enabled: boolean | null
  welcome_offer_type: WelcomeOfferType | null
  welcome_offer_value: number | null
  coupon_prefix: string | null
  coupon_validity_days: number | null
}

/**
 * Loads the per-business consent_settings row (migration 015, keyed
 * by business_id since migration 033/034) and fills in platform
 * defaults for anything unset. The keyword lists themselves
 * (`keywords.optOut`/`optIn`) are passed through as stored —
 * classifyConsentKeyword() already falls back to
 * DEFAULT_CONSENT_KEYWORDS internally when a list is empty, so this
 * function doesn't duplicate that decision.
 */
export async function resolveConsentSettings(
  db: SupabaseClient,
  businessId: string,
): Promise<ResolvedConsentSettings> {
  const { data } = await db
    .from('consent_settings')
    .select(
      'opt_out_keywords, opt_in_keywords, opt_out_reply_en, opt_out_reply_ta, opt_in_reply_en, opt_in_reply_ta, qr_welcome_en, qr_welcome_ta, qr_already_subscribed_en, qr_already_subscribed_ta, welcome_offer_enabled, welcome_offer_type, welcome_offer_value, coupon_prefix, coupon_validity_days',
    )
    .eq('business_id', businessId)
    .maybeSingle()

  const row = data as ConsentSettingsRow | null

  return {
    keywords: {
      optOut: row?.opt_out_keywords ?? DEFAULT_CONSENT_KEYWORDS.optOut,
      optIn: row?.opt_in_keywords ?? DEFAULT_CONSENT_KEYWORDS.optIn,
    },
    replies: {
      optOutReplyEn: row?.opt_out_reply_en || DEFAULT_CONSENT_REPLIES.optOutReplyEn,
      optOutReplyTa: row?.opt_out_reply_ta || DEFAULT_CONSENT_REPLIES.optOutReplyTa,
      optInReplyEn: row?.opt_in_reply_en || DEFAULT_CONSENT_REPLIES.optInReplyEn,
      optInReplyTa: row?.opt_in_reply_ta || DEFAULT_CONSENT_REPLIES.optInReplyTa,
    },
    qrReplies: {
      qrWelcomeEn: row?.qr_welcome_en || DEFAULT_QR_REPLIES.qrWelcomeEn,
      qrWelcomeTa: row?.qr_welcome_ta || DEFAULT_QR_REPLIES.qrWelcomeTa,
      qrAlreadySubscribedEn:
        row?.qr_already_subscribed_en || DEFAULT_QR_REPLIES.qrAlreadySubscribedEn,
      qrAlreadySubscribedTa:
        row?.qr_already_subscribed_ta || DEFAULT_QR_REPLIES.qrAlreadySubscribedTa,
    },
    // No row at all (never touched Settings → Offers) preserves the
    // pre-M1-4 behavior: the welcome coupon was unconditionally on.
    // Once a row exists, welcome_offer_enabled (default FALSE, 027)
    // is the real toggle — an owner must explicitly turn it on.
    welcomeOfferEnabled: row ? (row.welcome_offer_enabled ?? false) : true,
    couponAmount: row?.welcome_offer_value ?? DEFAULT_COUPON_AMOUNT,
    couponPrefix: row?.coupon_prefix || DEFAULT_COUPON_PREFIX,
    couponType: row?.welcome_offer_type ?? 'amount_off',
    couponValidityDays: row?.coupon_validity_days ?? null,
  }
}

/**
 * Shop display name for consent reply templates: businesses.name
 * (Phase 1 — migration 023), keyed by the resolved business_id, with
 * a generic fallback so a reply never goes out with a literal
 * "{shop}" in it. businesses.name is NOT NULL and always seeded
 * (migration 023), so the fallback is only for an unexpected query
 * failure, not the normal case.
 */
export async function resolveBusinessName(
  db: SupabaseClient,
  config: { business_id: string },
): Promise<string> {
  const { data } = await db.from('businesses').select('name').eq('id', config.business_id).maybeSingle()

  return data?.name || 'us'
}
