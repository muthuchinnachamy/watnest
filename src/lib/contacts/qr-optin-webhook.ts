import type { SupabaseClient } from '@supabase/supabase-js'
import { engineSendText } from '@/lib/automations/meta-send'
import { recordOptIn } from './consent'
import { detectReplyLanguage } from './consent-webhook'
import { STANDEE_SMALL_PRINT } from './qr-optin'
import type { QrReplyTexts } from './consent-settings'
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
    .insert({ user_id: userId, name, color: '#f59e0b' })
    .select('id')
    .single()

  if (error || !created) {
    throw new Error(`findOrCreateTag: failed to create tag "${name}": ${error?.message}`)
  }
  return created.id as string
}

function generateWelcomeCode(): string {
  return String(Math.floor(1000 + Math.random() * 9000))
}

export interface HandleQrOptInArgs {
  /** Used for the consent-event RPC and tag writes only — the actual
   *  send goes through engineSendText's own service-role client. */
  db: SupabaseClient
  userId: string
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
  rawMessageId?: string
}

/**
 * Handles a QR standee opt-in ("OFFERS #<source>"). Mirrors
 * consent-webhook.ts's handleConsentKeywordMessage shape, but is kept
 * in its own module — this is a regex+capture match against a dynamic
 * source, not T3's fixed-list exact match, and has its own tag/
 * welcome-code side effects that don't belong on the STOP/START path.
 *
 * Scope note: the WELCOME-<code> is generated and sent only — nothing
 * persists it for later redemption lookup yet. Building that tracking
 * (an offer_claims-style table) is T8's job, not this one.
 */
export async function handleQrOptInMessage(args: HandleQrOptInArgs): Promise<void> {
  const {
    db,
    userId,
    contactId,
    conversationId,
    currentOptInStatus,
    source,
    messageText,
    businessName,
    qrReplies,
    rawMessageId,
  } = args

  const lang = detectReplyLanguage(messageText)

  if (currentOptInStatus === 'yes') {
    const text = lang === 'ta' ? qrReplies.qrAlreadySubscribedTa : qrReplies.qrAlreadySubscribedEn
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
    source: 'qr',
    channel: source,
    consentText: `${messageText} — ${STANDEE_SMALL_PRINT}`,
    rawMessageId,
  })

  try {
    const tagId = await findOrCreateTag(db, userId, `optin:${source}`)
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

  const code = generateWelcomeCode()
  const template = lang === 'ta' ? qrReplies.qrWelcomeTa : qrReplies.qrWelcomeEn
  const text = template.replace('{shop}', businessName).replace('{code}', code)

  try {
    await engineSendText({ userId, conversationId, contactId, text })
  } catch (err) {
    console.error('[qr-optin] welcome send failed:', err instanceof Error ? err.message : err)
  }
}
