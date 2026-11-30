import type { SupabaseClient } from '@supabase/supabase-js'
import { engineSendText, engineSendVideo } from '@/lib/automations/meta-send'
import { recordOptIn } from './consent'
import {
  matchesGreetingTrigger,
  isYesReply,
  isWithinThrottle,
  isMediaExpired,
  buildWelcomeText,
  DEMO_VIDEO_CAPTION,
  REPEAT_GREETING_TEXT,
  YES_REPLY_TEXT,
  DEMO_INTERESTED_TAG,
} from './demo-greeting'
import type { OptInStatus } from '@/types'

const DEMO_MEDIA_KEY = 'demo_video'

export interface VideoRef {
  id?: string
  link?: string
}

export interface ResolveVideoDeps {
  now?: Date
  /** Uploads the video to Meta and returns the new media id. Throws
   *  on any failure (disk, Meta API) — caller falls back to the link. */
  uploadFromDisk: () => Promise<string>
  publicLinkFallback: string
  /** Skip the cached-id check and re-upload unconditionally — used
   *  for the one-retry-after-a-failed-send path, since a send can
   *  fail with a media error (id invalidated on Meta's side) before
   *  our own 25-day clock would have caught it. */
  forceRefresh?: boolean
}

export interface AppMediaIds {
  userId: string
  businessId: string
  phoneNumberId: string
}

/**
 * Looks up the cached Meta media id for the demo video (app_media,
 * key='demo_video'), re-uploading when missing, older than
 * MEDIA_MAX_AGE_DAYS, or `forceRefresh` is set. If the upload itself
 * fails, returns the public Storage link instead so the caller can
 * still send by `link`.
 *
 * Phase 1 — keyed by phone_number_id, not userId: a Meta media id is
 * tied to the specific phone number it was uploaded through, so a
 * business with two WhatsApp numbers needs two independently cached
 * media ids (migration 023's idx_app_media_phone_key). userId is
 * still stored (NOT NULL, kept for RLS) but is no longer the lookup key.
 */
export async function resolveDemoVideoRef(
  db: SupabaseClient,
  ids: AppMediaIds,
  deps: ResolveVideoDeps,
): Promise<VideoRef> {
  const now = deps.now ?? new Date()

  if (!deps.forceRefresh) {
    const { data: row } = await db
      .from('app_media')
      .select('media_id, uploaded_at')
      .eq('phone_number_id', ids.phoneNumberId)
      .eq('key', DEMO_MEDIA_KEY)
      .maybeSingle()

    if (row?.media_id && !isMediaExpired(row.uploaded_at, now)) {
      return { id: row.media_id }
    }
  }

  try {
    const mediaId = await deps.uploadFromDisk()
    await db.from('app_media').upsert(
      {
        user_id: ids.userId,
        business_id: ids.businessId,
        phone_number_id: ids.phoneNumberId,
        key: DEMO_MEDIA_KEY,
        media_id: mediaId,
        uploaded_at: now.toISOString(),
      },
      { onConflict: 'phone_number_id,key' },
    )
    return { id: mediaId }
  } catch (err) {
    console.error(
      '[greeting] demo video upload failed, falling back to link:',
      err instanceof Error ? err.message : err,
    )
    return { link: deps.publicLinkFallback }
  }
}

async function findOrCreateTag(db: SupabaseClient, userId: string, businessId: string, name: string): Promise<string> {
  const { data: existing } = await db
    .from('tags')
    .select('id')
    .eq('user_id', userId)
    .eq('name', name)
    .maybeSingle()
  if (existing?.id) return existing.id as string

  const { data: created, error } = await db
    .from('tags')
    .insert({ user_id: userId, business_id: businessId, name, color: '#10b981' })
    .select('id')
    .single()
  if (error || !created) {
    throw new Error(`findOrCreateTag: failed to create tag "${name}": ${error?.message}`)
  }
  return created.id as string
}

const DEMO_PROSPECT_TAG = 'demo_prospect'

/**
 * Side effect for "OFFERS #demo" (webhook/route.ts) — tags the
 * contact and records consent with source='keyword' (not 'qr': this
 * is the demo flow's own lead-capture, distinct from a genuine QR
 * shop-discount opt-in). No coupon is created for this source.
 */
export async function recordDemoProspect(
  db: SupabaseClient,
  userId: string,
  businessId: string,
  contactId: string,
  messageText: string,
  rawMessageId?: string,
): Promise<void> {
  try {
    await recordOptIn(db, { contactId, source: 'keyword', consentText: messageText, rawMessageId })
  } catch (err) {
    console.error('[greeting] demo_prospect consent recording failed:', err instanceof Error ? err.message : err)
  }
  try {
    const tagId = await findOrCreateTag(db, userId, businessId, DEMO_PROSPECT_TAG)
    await db
      .from('contact_tags')
      .upsert(
        { contact_id: contactId, tag_id: tagId, business_id: businessId },
        { onConflict: 'contact_id,tag_id', ignoreDuplicates: true },
      )
  } catch (err) {
    console.error('[greeting] demo_prospect tagging failed:', err instanceof Error ? err.message : err)
  }
}

export interface GreetingContact {
  name?: string | null
  opt_in_status: OptInStatus
  last_demo_sent_at?: string | null
}

export interface HandleGreetingArgs {
  db: SupabaseClient
  userId: string
  businessId: string
  /** Phase 1 — keys the app_media demo-video cache; a Meta media id
   *  is tied to the specific number it was uploaded through. */
  phoneNumberId: string
  contactId: string
  conversationId: string
  contact: GreetingContact
  text: string
  now?: Date
  sendText?: typeof engineSendText
  sendVideo?: typeof engineSendVideo
  resolveVideo?: typeof resolveDemoVideoRef
  uploadFromDisk?: () => Promise<string>
  publicLinkFallback?: string
  /**
   * When true, a repeat greeting inside the throttle window sends
   * nothing here — the caller (webhook route.ts) takes over instead,
   * e.g. to launch the catalog flow rather than a plain "Hi again"
   * text. Used by the demo business only; every other caller keeps
   * the default (send REPEAT_GREETING_TEXT).
   */
  suppressRepeatText?: boolean
}

export interface HandleGreetingResult {
  handled: boolean
  outcome?: 'suppressed_opted_out' | 'yes_tagged' | 'throttled_repeat' | 'demo_sent' | 'demo_text_only'
}

/**
 * Handles the greeting-trigger / "YES" branch of the inbound webhook
 * pipeline (src/app/api/whatsapp/webhook/route.ts's processMessage).
 * Returns `{handled: false}` immediately for any message that isn't
 * one of these two triggers, so the caller falls through to the
 * existing consent/QR/flows/automations handling unchanged.
 */
export async function handleGreetingMessage(args: HandleGreetingArgs): Promise<HandleGreetingResult> {
  const {
    db,
    userId,
    businessId,
    phoneNumberId,
    contactId,
    conversationId,
    contact,
    text,
    now = new Date(),
    sendText = engineSendText,
    sendVideo = engineSendVideo,
    resolveVideo = resolveDemoVideoRef,
  } = args

  const isYes = isYesReply(text)
  const isGreeting = !isYes && matchesGreetingTrigger(text)
  if (!isYes && !isGreeting) return { handled: false }

  // Opted-out contacts get nothing from this flow, regardless of
  // what they typed — requirement 6.
  if (contact.opt_in_status === 'no') {
    return { handled: true, outcome: 'suppressed_opted_out' }
  }

  if (isYes) {
    try {
      const tagId = await findOrCreateTag(db, userId, businessId, DEMO_INTERESTED_TAG)
      await db
        .from('contact_tags')
        .upsert(
          { contact_id: contactId, tag_id: tagId, business_id: businessId },
          { onConflict: 'contact_id,tag_id', ignoreDuplicates: true },
        )
    } catch (err) {
      console.error('[greeting] demo_interested tagging failed:', err instanceof Error ? err.message : err)
    }
    // The tag plus this reply landing in the inbox (bumping
    // last_message_at/unread_count, same as every other send) is the
    // notification — see the reply for why this doesn't warrant a
    // separate tasks/notifications feature.
    await sendText({ userId, conversationId, contactId, text: YES_REPLY_TEXT }).catch((err) =>
      console.error('[greeting] YES reply failed:', err instanceof Error ? err.message : err),
    )
    return { handled: true, outcome: 'yes_tagged' }
  }

  if (isWithinThrottle(contact.last_demo_sent_at, now)) {
    if (!args.suppressRepeatText) {
      await sendText({ userId, conversationId, contactId, text: REPEAT_GREETING_TEXT }).catch((err) =>
        console.error('[greeting] repeat reply failed:', err instanceof Error ? err.message : err),
      )
    }
    return { handled: true, outcome: 'throttled_repeat' }
  }

  await sendText({ userId, conversationId, contactId, text: buildWelcomeText(contact.name) })

  const uploadFromDisk = args.uploadFromDisk ?? (() => Promise.reject(new Error('uploadFromDisk not configured')))
  const publicLinkFallback = args.publicLinkFallback ?? ''

  try {
    const ref = await resolveVideo(db, { userId, businessId, phoneNumberId }, { now, uploadFromDisk, publicLinkFallback })
    const video = ref.id ? { id: ref.id } : { link: ref.link! }
    try {
      await sendVideo({ userId, conversationId, contactId, video, caption: DEMO_VIDEO_CAPTION })
    } catch (sendErr) {
      // A cached media id can be rejected by Meta (media error) even
      // before our own 25-day clock would flag it — re-upload once
      // and retry the send, same as a proactive expiry would.
      if (!ref.id) throw sendErr
      console.warn(
        '[greeting] cached media id rejected, re-uploading once:',
        sendErr instanceof Error ? sendErr.message : sendErr,
      )
      const retryRef = await resolveVideo(db, { userId, businessId, phoneNumberId }, { now, uploadFromDisk, publicLinkFallback, forceRefresh: true })
      const retryVideo = retryRef.id ? { id: retryRef.id } : { link: retryRef.link! }
      await sendVideo({ userId, conversationId, contactId, video: retryVideo, caption: DEMO_VIDEO_CAPTION })
    }
    await db.from('contacts').update({ last_demo_sent_at: now.toISOString() }).eq('id', contactId)
    return { handled: true, outcome: 'demo_sent' }
  } catch (err) {
    // Text (a) already sent — degrade gracefully rather than
    // crashing the webhook over a video failure.
    console.error('[greeting] demo video send failed:', err instanceof Error ? err.message : err)
    return { handled: true, outcome: 'demo_text_only' }
  }
}
