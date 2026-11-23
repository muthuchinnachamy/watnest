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

/**
 * Gets the contact's existing coupon (one per contact, not per QR
 * source — a rescan of any standee must show the SAME code, never
 * mint a new one) or creates it on first opt-in. `source` is only
 * recorded on creation — it doesn't change on a later scan from a
 * different standee.
 */
async function getOrCreateCoupon(
  db: SupabaseClient,
  userId: string,
  contactId: string,
  source: string,
  amount: number,
): Promise<{ code: string; amount: number }> {
  const { data: existing } = await db
    .from('contact_coupons')
    .select('code, amount')
    .eq('contact_id', contactId)
    .maybeSingle()
  if (existing) return { code: existing.code as string, amount: existing.amount as number }

  const code = generateWelcomeCode()
  const { data: created, error } = await db
    .from('contact_coupons')
    .insert({ user_id: userId, contact_id: contactId, source, code, amount })
    .select('code, amount')
    .single()
  if (created) return { code: created.code as string, amount: created.amount as number }

  // Unique-violation race (two scans landing at once) — someone else
  // won the insert; re-select instead of failing the reply.
  const { data: raceWinner } = await db
    .from('contact_coupons')
    .select('code, amount')
    .eq('contact_id', contactId)
    .maybeSingle()
  if (raceWinner) return { code: raceWinner.code as string, amount: raceWinner.amount as number }

  throw new Error(`getOrCreateCoupon: failed to create coupon: ${error?.message}`)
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
  /** Per-account coupon amount (consent_settings.coupon_amount) —
   *  substituted into qrReplies' {amount} placeholder instead of a
   *  hardcoded value. */
  couponAmount: number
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
    couponAmount,
    rawMessageId,
  } = args

  const lang = detectReplyLanguage(messageText)

  if (currentOptInStatus === 'yes') {
    const { code, amount } = await getOrCreateCoupon(db, userId, contactId, source, couponAmount)
    const template = lang === 'ta' ? qrReplies.qrAlreadySubscribedTa : qrReplies.qrAlreadySubscribedEn
    const text = template.replace('{code}', code).replace('{amount}', String(amount))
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

  const { code, amount } = await getOrCreateCoupon(db, userId, contactId, source, couponAmount)
  const template = lang === 'ta' ? qrReplies.qrWelcomeTa : qrReplies.qrWelcomeEn
  const text = template.replace('{shop}', businessName).replace('{code}', code).replace('{amount}', String(amount))

  try {
    await engineSendText({ userId, conversationId, contactId, text })
  } catch (err) {
    console.error('[qr-optin] welcome send failed:', err instanceof Error ? err.message : err)
  }
}
