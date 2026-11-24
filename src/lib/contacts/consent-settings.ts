import type { SupabaseClient } from '@supabase/supabase-js'
import { DEFAULT_CONSENT_KEYWORDS, type ConsentKeywordConfig } from './consent-keywords'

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
 * Platform defaults for the QR standee opt-in flow (T4). `{shop}` and
 * `{code}` are substituted the same way `{shop}` is in
 * DEFAULT_CONSENT_REPLIES — see src/lib/contacts/qr-optin.ts.
 */
export const DEFAULT_QR_REPLIES: QrReplyTexts = {
  qrWelcomeEn:
    'Thanks for joining {shop} offers! 🎉 Your ₹{amount} off code: WELCOME-{code}. Show this at the counter. Reply STOP anytime.',
  qrWelcomeTa:
    '{shop} சலுகைகளில் இணைந்ததற்கு நன்றி! 🎉 உங்கள் ₹{amount} தள்ளுபடி குறியீடு: WELCOME-{code}. கவுண்டரில் இதைக் காண்பிக்கவும். எப்போது வேண்டுமானாலும் STOP எனப் பதிலளிக்கவும்.',
  qrAlreadySubscribedEn: "You're already subscribed 🎉 Your code: WELCOME-{code}",
  qrAlreadySubscribedTa: 'நீங்கள் ஏற்கெனவே குழுசேர்ந்துள்ளீர்கள் 🎉 உங்கள் குறியீடு: WELCOME-{code}',
}

/** Default pilot-phase coupon amount (₹) when an account hasn't set
 *  its own in consent_settings.coupon_amount. */
export const DEFAULT_COUPON_AMOUNT = 50

export interface ResolvedConsentSettings {
  keywords: ConsentKeywordConfig
  replies: ConsentReplyTexts
  qrReplies: QrReplyTexts
  couponAmount: number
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
  coupon_amount: number | null
}

/**
 * Loads the per-account consent_settings row (migration 015) and
 * fills in platform defaults for anything unset. The keyword lists
 * themselves (`keywords.optOut`/`optIn`) are passed through as
 * stored — classifyConsentKeyword() already falls back to
 * DEFAULT_CONSENT_KEYWORDS internally when a list is empty, so this
 * function doesn't duplicate that decision.
 */
export async function resolveConsentSettings(
  db: SupabaseClient,
  userId: string,
): Promise<ResolvedConsentSettings> {
  const { data } = await db
    .from('consent_settings')
    .select(
      'opt_out_keywords, opt_in_keywords, opt_out_reply_en, opt_out_reply_ta, opt_in_reply_en, opt_in_reply_ta, qr_welcome_en, qr_welcome_ta, qr_already_subscribed_en, qr_already_subscribed_ta, coupon_amount',
    )
    .eq('user_id', userId)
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
    couponAmount: row?.coupon_amount ?? DEFAULT_COUPON_AMOUNT,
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
