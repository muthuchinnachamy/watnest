import type { SupabaseClient } from '@supabase/supabase-js'
import { engineSendText } from '@/lib/automations/meta-send'
import { recordOptIn, recordOptOut } from './consent'
import type { ConsentKeywordClassification } from './consent-keywords'
import type { ConsentReplyTexts } from './consent-settings'

const TAMIL_SCRIPT_RE = /[\u0B80-\u0BFF]/

/** Tamil script anywhere in the message → reply in Tamil, else English. */
export function detectReplyLanguage(text: string): 'ta' | 'en' {
  return TAMIL_SCRIPT_RE.test(text) ? 'ta' : 'en'
}

export interface HandleConsentKeywordArgs {
  /** Used for the consent-event RPC only — the actual send goes
   *  through engineSendText's own service-role client. */
  db: SupabaseClient
  classification: ConsentKeywordClassification
  userId: string
  contactId: string
  conversationId: string
  /** The inbound message text that triggered this — stored as the
   *  opt-in consent_text, and used to detect reply language. */
  messageText: string
  businessName: string
  replies: ConsentReplyTexts
  rawMessageId?: string
}

/**
 * Single entry point for both STOP and START keywords, called by the
 * webhook strictly before any automation/flow dispatch (T2's
 * duplicate-message guard already ran by the time this is reached).
 *
 * T4 extends the opt_in branch with welcome-flow logic — this
 * function is deliberately the one place that decision slots into,
 * so T4 doesn't need its own copy of the keyword-triggered consent
 * recording.
 */
export async function handleConsentKeywordMessage(
  args: HandleConsentKeywordArgs,
): Promise<void> {
  const {
    db,
    classification,
    userId,
    contactId,
    conversationId,
    messageText,
    businessName,
    replies,
    rawMessageId,
  } = args

  const lang = detectReplyLanguage(messageText)
  let template: string

  if (classification === 'opt_out') {
    await recordOptOut(db, { contactId, source: 'keyword', rawMessageId })
    template = lang === 'ta' ? replies.optOutReplyTa : replies.optOutReplyEn
  } else {
    // opt_in — T4 extends this branch with welcome-flow logic.
    // source='keyword' here (not 'qr') — T4's wa.me prefilled-text
    // path ("OFFERS #<source>") is a separate opt-in entry point
    // that records 'qr' instead.
    await recordOptIn(db, {
      contactId,
      source: 'keyword',
      consentText: messageText,
      rawMessageId,
    })
    template = lang === 'ta' ? replies.optInReplyTa : replies.optInReplyEn
  }

  const text = template.replace('{shop}', businessName)

  try {
    await engineSendText({ userId, conversationId, contactId, text })
  } catch (err) {
    // The consent change above already persisted — a failed
    // confirmation send must not undo it. Log and move on; the
    // customer's opt-out/opt-in still took effect.
    console.error(
      '[consent-webhook] confirmation send failed:',
      err instanceof Error ? err.message : err,
    )
  }
}
