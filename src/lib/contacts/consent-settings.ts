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

export interface ResolvedConsentSettings {
  keywords: ConsentKeywordConfig
  replies: ConsentReplyTexts
}

interface ConsentSettingsRow {
  opt_out_keywords: string[] | null
  opt_in_keywords: string[] | null
  opt_out_reply_en: string | null
  opt_out_reply_ta: string | null
  opt_in_reply_en: string | null
  opt_in_reply_ta: string | null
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
      'opt_out_keywords, opt_in_keywords, opt_out_reply_en, opt_out_reply_ta, opt_in_reply_en, opt_in_reply_ta',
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
  }
}

/**
 * Shop display name for consent reply templates: whatsapp_config's
 * business_name (migration 015) first, then the account owner's
 * profile name, then a generic fallback so a reply never goes out
 * with a literal "{shop}" in it.
 */
export async function resolveBusinessName(
  db: SupabaseClient,
  config: { user_id: string; business_name?: string | null },
): Promise<string> {
  if (config.business_name) return config.business_name

  const { data } = await db
    .from('profiles')
    .select('full_name')
    .eq('user_id', config.user_id)
    .maybeSingle()

  return data?.full_name || 'us'
}
