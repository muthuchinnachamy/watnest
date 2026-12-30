import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { decrypt, encrypt, isLegacyFormat } from '@/lib/whatsapp/encryption'
import { assertBusinessActive } from '@/lib/business/access'
import { canUseAutoReply, type BusinessPlanContext } from '@/lib/plans/features'
import { reportError } from '@/lib/errors/report'
import { checkRateLimit } from '@/lib/rate-limit'
import { getWhatsAppClient } from '@/lib/whatsapp/account-resolver'
import { parseMetaStatusError } from '@/lib/whatsapp/meta-error-hints'
import { getMediaUrl, downloadMedia, uploadMedia } from '@/lib/whatsapp/meta-api'
import { normalizePhone, phonesMatch } from '@/lib/whatsapp/phone-utils'
import { verifyMetaWebhookSignature, verifyWebhookVerifyToken } from '@/lib/whatsapp/webhook-signature'
import { runAutomationsForTrigger } from '@/lib/automations/engine'
import { dispatchInboundToFlows } from '@/lib/flows/engine'
import { handleDemoSwitchMessage } from '@/lib/flows/demo-switcher'
import { classifyConsentKeyword } from '@/lib/contacts/consent-keywords'
import { resolveConsentSettings, resolveBusinessName } from '@/lib/contacts/consent-settings'
import { handleConsentKeywordMessage } from '@/lib/contacts/consent-webhook'
import { matchQrOptIn, isBareOffersKeyword } from '@/lib/contacts/qr-optin'
import { handleQrOptInMessage } from '@/lib/contacts/qr-optin-webhook'
import { findQrTagOwner, buildForeignTagReplyText } from '@/lib/contacts/qr-tag-routing'
import { detectReplyLanguage } from '@/lib/contacts/consent-webhook'
import { handleButtonTap } from '@/lib/broadcasts/handle-button-tap'
import { handleGreetingMessage, recordDemoProspect } from '@/lib/contacts/demo-greeting-webhook'
import { handleCatalogReply, handleCatalogText } from '@/lib/catalog/catalog-webhook'
import { engineSendText } from '@/lib/automations/meta-send'
import {
  handleTemplateStatusUpdate,
  handleTemplateQualityUpdate,
  type TemplateStatusUpdateValue,
  type TemplateQualityUpdateValue,
} from '@/lib/whatsapp/template-status-webhook'
import {
  handleAccountUpdate,
  handleSmbMessageEchoes,
  handleHistorySync,
  handleSmbAppStateSync,
  type AccountUpdateValue,
  type MessageEchoesValue,
  type HistoryValue,
  type SmbAppStateSyncValue,
} from '@/lib/whatsapp/coexistence-webhook'
import { CONTENT_TYPE_ALLOWLIST } from '@/lib/whatsapp/content-types'
import { isDemoBusiness } from '@/lib/leads/demo-business'
import { isLeadSourceTag, START_KEYWORD_RE, type LeadSourceTag } from '@/lib/leads/lead-capture'
import { DEMO_KEYWORD_RE } from '@/lib/leads/lead-return'
import {
  recordLeadContact,
  enterProspectFlow,
  restartProspectFlow,
  restartIfReturningDemoKeyword,
  handleProspectReply,
  handleProspectFreeText,
  isAwaitingFirstCatalogAction,
  recordFirstCatalogActionForLead,
} from '@/lib/leads/lead-capture-webhook'

const DEMO_VIDEO_PATH = join(process.cwd(), 'public', 'demo', 'watnest-demo.mp4')
const DEMO_VIDEO_STORAGE_PATH = 'demo/watnest-demo.mp4'

/** Uploads the demo video to Meta once; the orchestrator caches the
 *  returned media id in app_media and only calls this again when the
 *  cache is missing/stale or a send failed. Throws if the file isn't
 *  on disk yet — the caller falls back to the Storage public link. */
async function uploadDemoVideoFromDisk(phoneNumberId: string, accessToken: string): Promise<string> {
  if (!existsSync(DEMO_VIDEO_PATH)) {
    throw new Error(`demo video not found at ${DEMO_VIDEO_PATH}`)
  }
  const buffer = readFileSync(DEMO_VIDEO_PATH)
  const { mediaId } = await uploadMedia({
    phoneNumberId,
    accessToken,
    buffer,
    mimeType: 'video/mp4',
    filename: 'watnest-demo.mp4',
  })
  return mediaId
}

function demoVideoPublicLink(): string {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  return `${base}/storage/v1/object/public/public-assets/${DEMO_VIDEO_STORAGE_PATH}`
}

// Lazy-initialized to avoid build-time crash when env vars are missing
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _adminClient: any = null
function supabaseAdmin() {
  if (!_adminClient) {
    _adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )
  }
  return _adminClient
}

interface WhatsAppMessage {
  id: string
  from: string
  timestamp: string
  type: string
  text?: { body: string }
  image?: { id: string; mime_type: string; caption?: string }
  video?: { id: string; mime_type: string; caption?: string }
  document?: { id: string; mime_type: string; filename?: string; caption?: string }
  audio?: { id: string; mime_type: string }
  sticker?: { id: string; mime_type: string }
  location?: { latitude: number; longitude: number; name?: string; address?: string }
  reaction?: { message_id: string; emoji: string }
  /**
   * Set when the customer taps a quick-reply button on a TEMPLATE
   * message we sent (type `'button'`) — distinct from `interactive`
   * below, which only fires for an interactive (Flows) message.
   * `payload` is whatever we put on the button at send time; for a
   * broadcast's button action (T8) that's `BTN:<action>:<broadcastId>`
   * (see src/lib/broadcasts/button-actions.ts).
   */
  button?: { payload: string; text: string }
  /**
   * Set when the customer taps a button or list row on an interactive
   * message we sent. `button_reply.id` / `list_reply.id` is whatever id
   * we put on the button/row when sending — the Flows engine uses this
   * to advance the per-contact run.
   */
  interactive?: {
    type: 'button_reply' | 'list_reply'
    button_reply?: { id: string; title: string }
    list_reply?: { id: string; title: string; description?: string }
  }
  /** Present when the customer swipe-replies to one of our messages. */
  context?: { id: string }
}

interface WhatsAppWebhookEntry {
  id: string
  changes: Array<{
    value: {
      messaging_product?: string
      // Only present for phone-number-scoped fields (messages,
      // statuses) — a template status/quality update is WABA-scoped
      // (entry.id is the waba_id) and has no metadata/phone_number_id
      // at all, hence optional rather than the WhatsAppMessage/
      // statuses branches' implicit assumption that it always exists.
      metadata?: {
        display_phone_number: string
        phone_number_id: string
      }
      contacts?: Array<{
        profile: { name: string }
        wa_id: string
      }>
      messages?: WhatsAppMessage[]
      statuses?: Array<{
        id: string
        status: string
        timestamp: string
        recipient_id: string
        /** Present when status='failed' — Meta's own error detail,
         *  not just the bare status string. */
        errors?: unknown[]
      }>
    } & Partial<TemplateStatusUpdateValue> &
      Partial<TemplateQualityUpdateValue> &
      Partial<AccountUpdateValue> &
      Partial<MessageEchoesValue> &
      Partial<HistoryValue> &
      Partial<SmbAppStateSyncValue>
    field: string
  }>
}

/**
 * Best-effort extraction of `entry[0].id` (the WABA id) from a webhook
 * POST body that failed signature verification — diagnostic only, so
 * malformed/non-JSON bodies just yield null instead of throwing.
 * Never used for anything but a log/error-report hint: the body is
 * unauthenticated at this point and its content is otherwise ignored.
 */
function extractFirstEntryId(rawBody: string): string | null {
  try {
    const parsed = JSON.parse(rawBody) as { entry?: Array<{ id?: string }> }
    return parsed.entry?.[0]?.id ?? null
  } catch {
    return null
  }
}

// GET - Webhook verification
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const mode = searchParams.get('hub.mode')
    const challenge = searchParams.get('hub.challenge')
    const verifyToken = searchParams.get('hub.verify_token')

    if (mode !== 'subscribe' || !challenge || !verifyToken) {
      return NextResponse.json(
        { error: 'Missing verification parameters' },
        { status: 400 }
      )
    }

    // Production path: a single env-configured token, checked with a
    // constant-time compare — no DB round trip, works before any
    // whatsapp_config/whatsapp_accounts row exists. The legacy
    // per-row whatsapp_config lookup below only runs when
    // WHATSAPP_WEBHOOK_VERIFY_TOKEN is unset (local/dev use).
    const envResult = verifyWebhookVerifyToken(verifyToken)
    if (envResult !== null) {
      if (!envResult) {
        return NextResponse.json({ error: 'Verification token mismatch' }, { status: 403 })
      }
      return new Response(challenge, {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      })
    }

    // Dev fallback — fetch all whatsapp configs to check verify tokens
    const { data: configs, error: configError } = await supabaseAdmin()
      .from('whatsapp_config')
      .select('id, verify_token')

    if (configError || !configs) {
      console.error('Error fetching configs for verification:', configError)
      return NextResponse.json(
        { error: 'Verification failed' },
        { status: 403 }
      )
    }

    // Check if any config's verify_token matches. Also collect the
    // matching row so we can opportunistically upgrade its token to
    // GCM if it was still in the legacy CBC format.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let matchedConfig: any = null
    for (const config of configs) {
      if (!config.verify_token) continue
      try {
        if (decrypt(config.verify_token) === verifyToken) {
          matchedConfig = config
          break
        }
      } catch {
        // Malformed / wrong-key token row — skip it and keep checking.
      }
    }

    if (matchedConfig) {
      // Fire-and-forget GCM upgrade. Safe to run on every subscribe
      // since it's a no-op once the column is already GCM.
      if (isLegacyFormat(matchedConfig.verify_token)) {
        void supabaseAdmin()
          .from('whatsapp_config')
          .update({ verify_token: encrypt(verifyToken) })
          .eq('id', matchedConfig.id)
          .then(({ error }: { error: unknown }) => {
            if (error) {
              console.warn(
                '[webhook] verify_token GCM upgrade failed:',
                (error as { message?: string })?.message ?? error,
              )
            }
          })
      }
      // Return challenge as plain text
      return new Response(challenge, {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      })
    }

    return NextResponse.json(
      { error: 'Verification token mismatch' },
      { status: 403 }
    )
  } catch (error) {
    console.error('Error in webhook GET verification:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

// POST - Receive messages
export async function POST(request: Request) {
  // Read raw body first so we can HMAC-verify the exact bytes Meta
  // signed. request.json() would re-encode and break the signature.
  const rawBody = await request.text()
  const signature = request.headers.get('x-hub-signature-256')

  if (!verifyMetaWebhookSignature(rawBody, signature)) {
    // 401 (not 200) — we want Meta's delivery dashboard to show failures
    // loudly if a misconfiguration causes signatures to stop matching,
    // rather than silently eating events.
    const entryId = extractFirstEntryId(rawBody)
    console.warn('[webhook] rejected request with invalid signature', { entryId })

    // Rate-limited (1 per 5 min, global): a misconfigured legacy app
    // hammering our webhook with its own (wrongly-signed) deliveries
    // must not flood app_errors — the console.warn above still fires
    // on every hit for anyone tailing logs live. No payload body is
    // ever logged, only the WABA id Meta puts in entry[0].id.
    if (checkRateLimit('webhook:invalid_signature', { limit: 1, windowMs: 5 * 60_000 }).success) {
      reportError({
        source: 'webhook',
        code: 'invalid_signature',
        message:
          `Rejected a webhook request with an invalid or missing x-hub-signature-256` +
          (entryId ? ` (entry id ${entryId})` : '') +
          ' — likely signed by a different Meta app',
        businessId: null,
        context: entryId ? { entry_id: entryId } : undefined,
      }).catch(() => {})
    }
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let body: { entry?: WhatsAppWebhookEntry[] }
  try {
    body = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  // Process asynchronously so we can ack Meta within their timeout.
  processWebhook(body).catch((error) => {
    console.error('Error processing webhook:', error)
  })

  return NextResponse.json({ status: 'received' }, { status: 200 })
}

/**
 * Resolves the business + owning user + live Meta token for an
 * inbound phone_number_id (Phase 1 — migration 023's whatsapp_accounts,
 * never the old single-row whatsapp_config). Returns null when the
 * number isn't routed to any account — the caller must park the raw
 * event in webhook_events rather than drop it (see recordUnroutedEvent).
 *
 * contacts/conversations stay user_id-scoped (explicit non-goal of
 * the Phase 1 migration), so this still needs a concrete user_id to
 * create rows under — the business's owner is the deterministic
 * choice for that, distinct from the token/account resolution itself.
 */
async function resolveBusinessForPhoneNumber(
  phoneNumberId: string,
): Promise<{ businessId: string; userId: string; accessToken: string } | null> {
  const { data: account } = await supabaseAdmin()
    .from('whatsapp_accounts')
    .select('business_id')
    .eq('phone_number_id', phoneNumberId)
    .maybeSingle()
  if (!account) return null

  const { data: owner } = await supabaseAdmin()
    .from('business_users')
    .select('user_id')
    .eq('business_id', account.business_id)
    .eq('role', 'owner')
    .limit(1)
    .maybeSingle()
  if (!owner) return null

  try {
    const client = await getWhatsAppClient(supabaseAdmin(), { phoneNumberId })
    return { businessId: account.business_id, userId: owner.user_id, accessToken: client.token }
  } catch (err) {
    console.error(
      '[webhook] account routed but token resolution failed:',
      err instanceof Error ? err.message : err,
    )
    return null
  }
}

/**
 * Debug-panel diagnostic only (migration 057) — records when this
 * specific WhatsApp account last received any webhook event, so an
 * admin can tell a quiet number apart from a quiet business. Best-
 * effort: a failure here must never affect message processing.
 */
async function touchLastWebhookAt(phoneNumberId: string): Promise<void> {
  try {
    const { error } = await supabaseAdmin()
      .from('whatsapp_accounts')
      .update({ last_webhook_at: new Date().toISOString() })
      .eq('phone_number_id', phoneNumberId)
    if (error) console.warn('[webhook] touchLastWebhookAt failed:', error.message)
  } catch (err) {
    console.warn('[webhook] touchLastWebhookAt threw:', err instanceof Error ? err.message : err)
  }
}

/**
 * "Never drop events silently" (Phase 1 requirement) — an inbound
 * event for a phone_number_id with no matching whatsapp_accounts row
 * gets parked here (status='unrouted', full payload preserved in
 * raw_payload) instead of the old silent `continue`. Upserts by
 * provider_event_id so a Meta redelivery doesn't create a duplicate
 * parked row.
 */
async function recordUnroutedEvent(
  phoneNumberId: string,
  providerEventId: string | undefined,
  rawPayload: unknown,
): Promise<void> {
  const eventId = providerEventId ?? `unrouted:${phoneNumberId}:${Date.now()}`
  console.warn('[webhook] unrouted phone_number_id — event parked, not dropped:', phoneNumberId, eventId)
  try {
    const { error } = await supabaseAdmin()
      .from('webhook_events')
      .upsert(
        {
          user_id: null,
          provider_event_id: eventId,
          status: 'unrouted',
          raw_payload: rawPayload,
          processed_at: new Date().toISOString(),
        },
        { onConflict: 'provider_event_id' },
      )
    if (error) console.error('[webhook] failed to park unrouted event:', error.message)
  } catch (err) {
    console.error('[webhook] recordUnroutedEvent threw:', err instanceof Error ? err.message : err)
  }
}

// Exported for tests (src/app/api/whatsapp/webhook/route.test.ts) — Next.js
// only looks for the GET/POST exports above, so this extra export has no
// effect on the deployed route.
export async function processWebhook(body: { entry?: WhatsAppWebhookEntry[] }) {
  if (!body.entry) return

  for (const entry of body.entry) {
    for (const change of entry.changes) {
      const value = change.value

      // Template events are WABA-scoped (entry.id is the waba_id),
      // not phone-number-scoped — no value.metadata at all, so this
      // must branch before the phone_number_id access below.
      if (change.field === 'message_template_status_update') {
        await handleTemplateStatusUpdate(supabaseAdmin(), entry.id, value).catch((err) =>
          console.error('[webhook] message_template_status_update failed:', err instanceof Error ? err.message : err),
        )
        continue
      }
      if (change.field === 'message_template_quality_update') {
        await handleTemplateQualityUpdate(supabaseAdmin(), entry.id, value).catch((err) =>
          console.error('[webhook] message_template_quality_update failed:', err instanceof Error ? err.message : err),
        )
        continue
      }

      // account_update (STATUS.md open item 3, Coexistence) is also
      // WABA-scoped — confirmed on Meta's own reference page that
      // PARTNER_REMOVED/ACCOUNT_OFFBOARDED/ACCOUNT_RECONNECTED never
      // carry a phone number or phone_number_id at all, only
      // entry.id and (for PARTNER_REMOVED) value.waba_info.waba_id.
      if (change.field === 'account_update') {
        await handleAccountUpdate(supabaseAdmin(), entry.id, value).catch((err) =>
          console.error('[webhook] account_update failed:', err instanceof Error ? err.message : err),
        )
        continue
      }

      if (!value.metadata) continue
      const phoneNumberId = value.metadata.phone_number_id
      const routed = await resolveBusinessForPhoneNumber(phoneNumberId)
      // Debug panel's "last webhook received" per account (migration
      // 057) — fire-and-forget, any event type counts (message or
      // status), never blocks the rest of processing.
      if (routed) void touchLastWebhookAt(phoneNumberId)

      // Coexistence fields (STATUS.md open item 3) — phone-scoped like
      // messages/statuses, but with their own payload shapes (see
      // coexistence-webhook.ts's header comment). An unrouted number
      // just drops these silently rather than parking them in
      // webhook_events — a Coexistence sync/echo for a number we've
      // never connected can't be attributed to any business.
      if (change.field === 'smb_message_echoes') {
        if (routed) {
          await handleSmbMessageEchoes(supabaseAdmin(), routed, value).catch((err) =>
            console.error('[webhook] smb_message_echoes failed:', err instanceof Error ? err.message : err),
          )
        }
        continue
      }
      if (change.field === 'history') {
        if (routed) {
          await handleHistorySync(supabaseAdmin(), phoneNumberId, routed, value).catch((err) =>
            console.error('[webhook] history failed:', err instanceof Error ? err.message : err),
          )
        }
        continue
      }
      if (change.field === 'smb_app_state_sync') {
        if (routed) {
          await handleSmbAppStateSync(supabaseAdmin(), phoneNumberId, routed, value).catch((err) =>
            console.error('[webhook] smb_app_state_sync failed:', err instanceof Error ? err.message : err),
          )
        }
        continue
      }

      // Handle status updates
      if (value.statuses) {
        for (const status of value.statuses) {
          if (!routed) {
            await recordUnroutedEvent(phoneNumberId, status.id, { statuses: [status] })
            continue
          }
          await handleStatusUpdate(status)
        }
      }

      // Handle incoming messages
      if (!value.messages || !value.contacts) continue

      if (!routed) {
        for (const message of value.messages) {
          await recordUnroutedEvent(phoneNumberId, message.id, { messages: [message], contacts: value.contacts })
        }
        continue
      }

      const config = { user_id: routed.userId, business_id: routed.businessId, phone_number_id: phoneNumberId }

      for (let i = 0; i < value.messages.length; i++) {
        const message = value.messages[i]
        const contact = value.contacts[i] || value.contacts[0]

        await processMessage(
          message,
          contact,
          config,
          routed.accessToken
        )
      }
    }
  }
}

// The happy-path status ladder — pending → sent → delivered → read →
// replied. Webhook replays must never regress a recipient back down
// this ladder.
//
// `failed` is NOT on this ladder. It's a terminal side branch that is
// only valid from the early states (pending / sent) — once Meta has
// delivered or the user has read or replied, a later "failed" status
// event is a bug in Meta's pipeline or a spoof attempt and must be
// ignored.
const RECIPIENT_STATUS_LADDER = [
  'pending',
  'sent',
  'delivered',
  'read',
  'replied',
] as const

function ladderLevel(s: string): number {
  const idx = (RECIPIENT_STATUS_LADDER as readonly string[]).indexOf(s)
  return idx < 0 ? -1 : idx
}

/**
 * Can a recipient transition from `current` to `incoming`?
 *   - Along the ladder, only forward moves are allowed.
 *   - `failed` is accepted only from `pending` or `sent`; it's refused
 *     once the recipient has reached any of the success states.
 */
function isValidStatusTransition(current: string, incoming: string): boolean {
  if (incoming === 'failed') {
    return current === 'pending' || current === 'sent'
  }
  if (current === 'failed') {
    return false // failed is terminal
  }
  const ci = ladderLevel(current)
  const ii = ladderLevel(incoming)
  if (ii < 0) return false // unknown incoming status
  if (ci < 0) return true // unknown current — accept anything on the ladder
  return ii > ci
}

async function handleStatusUpdate(status: {
  id: string
  status: string
  timestamp: string
  recipient_id: string
  errors?: unknown[]
}) {
  // Only present (and only meaningful) on a 'failed' status — Meta's
  // own error detail, not just the bare status string.
  const parsedError = status.status === 'failed' ? parseMetaStatusError(status.errors) : null
  const errorFields = parsedError
    ? {
        error_code: parsedError.code,
        error_title: parsedError.title,
        error_detail: parsedError.detail,
        error_raw: parsedError.raw,
      }
    : {}

  // 1) Mirror onto messages (legacy behavior) — Meta's status values
  //    already match the CHECK constraint on messages.status.
  const { error: msgErr } = await supabaseAdmin()
    .from('messages')
    .update({ status: status.status, ...errorFields })
    .eq('message_id', status.id)

  if (msgErr) {
    console.error('Error updating message status:', msgErr)
  }

  // 2) Mirror onto broadcast_recipients via whatsapp_message_id
  //    (added in migration 003). The aggregate trigger on
  //    broadcast_recipients re-derives the parent broadcast's
  //    sent/delivered/read/failed counts automatically.
  const tsIso = new Date(parseInt(status.timestamp) * 1000).toISOString()

  const { data: recipient, error: recFetchErr } = await supabaseAdmin()
    .from('broadcast_recipients')
    .select('id, status')
    .eq('whatsapp_message_id', status.id)
    .maybeSingle()

  if (recFetchErr) {
    console.error('Error fetching broadcast recipient:', recFetchErr)
    return
  }
  if (!recipient) return // message wasn't part of a broadcast — fine

  // Guard transitions — forward-only on the success ladder, and
  // `failed` only from pre-delivered states.
  if (!isValidStatusTransition(recipient.status, status.status)) return

  const update: Record<string, unknown> = { status: status.status, ...errorFields }
  if (status.status === 'sent' && !('sent_at' in update)) update.sent_at = tsIso
  if (status.status === 'delivered') update.delivered_at = tsIso
  if (status.status === 'read') update.read_at = tsIso

  const { error: recUpdateErr } = await supabaseAdmin()
    .from('broadcast_recipients')
    .update(update)
    .eq('id', recipient.id)

  if (recUpdateErr) {
    console.error('Error updating broadcast recipient status:', recUpdateErr)
  }
}

/**
 * If an inbound message's sender is on a still-unreplied
 * broadcast_recipients row, flip it to `replied` so the reply count
 * advances on the parent broadcast.
 *
 * Runs on a best-effort basis — failures here must not break the
 * main inbound-message flow, so errors are swallowed with a log.
 */
async function flagBroadcastReplyIfAny(userId: string, contactId: string) {
  try {
    // Most recent outbound broadcast that hasn't been replied to yet.
    const { data: recs, error } = await supabaseAdmin()
      .from('broadcast_recipients')
      .select('id, status, broadcast_id, broadcasts!inner(user_id)')
      .eq('contact_id', contactId)
      .eq('broadcasts.user_id', userId)
      .in('status', ['sent', 'delivered', 'read'])
      .order('created_at', { ascending: false })
      .limit(1)

    if (error || !recs || recs.length === 0) return

    const row = recs[0]
    const { error: updErr } = await supabaseAdmin()
      .from('broadcast_recipients')
      .update({ status: 'replied', replied_at: new Date().toISOString() })
      .eq('id', row.id)

    if (updErr) {
      console.error('Error marking broadcast recipient replied:', updErr)
    }
  } catch (err) {
    console.error('flagBroadcastReplyIfAny failed:', err)
  }
}

/**
 * Resolve a Meta-side message_id into the matching internal UUID, scoped
 * to one conversation. Returns null when we never received the parent
 * (e.g. a swipe-reply to a message older than this CRM install).
 */
async function lookupInternalIdByMetaId(
  metaId: string,
  conversationId: string
): Promise<string | null> {
  const { data, error } = await supabaseAdmin()
    .from('messages')
    .select('id')
    .eq('message_id', metaId)
    .eq('conversation_id', conversationId)
    .maybeSingle()
  if (error) {
    console.error('[webhook] lookupInternalIdByMetaId failed:', error.message)
    return null
  }
  return data?.id ?? null
}

/**
 * Persist an inbound reaction. WhatsApp reactions are not new messages —
 * they're per-(target, actor) state. We upsert / delete on
 * `message_reactions`, never write a row into `messages`.
 *
 * Best-effort: a missing parent (we never received it) is logged and
 * skipped so the webhook still acks 200 to Meta.
 */
async function handleReaction(
  message: WhatsAppMessage,
  conversationId: string,
  contactId: string
) {
  const reaction = message.reaction
  if (!reaction?.message_id) return

  const targetInternalId = await lookupInternalIdByMetaId(
    reaction.message_id,
    conversationId
  )
  if (!targetInternalId) {
    console.warn(
      '[webhook] reaction target message not found; skipping',
      reaction.message_id
    )
    return
  }

  // Empty emoji = removal (per Meta's Cloud API spec).
  if (!reaction.emoji) {
    const { error: delError } = await supabaseAdmin()
      .from('message_reactions')
      .delete()
      .eq('message_id', targetInternalId)
      .eq('actor_type', 'customer')
      .eq('actor_id', contactId)
    if (delError) {
      console.error('[webhook] reaction delete failed:', delError.message)
    }
    return
  }

  const { error: upsertError } = await supabaseAdmin()
    .from('message_reactions')
    .upsert(
      {
        message_id: targetInternalId,
        conversation_id: conversationId,
        actor_type: 'customer',
        actor_id: contactId,
        emoji: reaction.emoji,
      },
      { onConflict: 'message_id,actor_type,actor_id' }
    )
  if (upsertError) {
    console.error('[webhook] reaction upsert failed:', upsertError.message)
  }
}

/**
 * Best-effort replay-visibility log (migration 014's webhook_events).
 * Never the enforcement mechanism for idempotency — that's the
 * partial unique index on messages.message_id, enforced by
 * insert_inbound_message() — so a failure here must not interrupt
 * message processing. Upserts by provider_event_id: a redelivered
 * webhook updates processed_at/error on the same row instead of
 * creating a new one.
 */
async function logWebhookEvent(
  userId: string | null,
  providerEventId: string,
  error: string | null
) {
  try {
    const { error: logErr } = await supabaseAdmin()
      .from('webhook_events')
      .upsert(
        {
          user_id: userId,
          provider_event_id: providerEventId,
          processed_at: new Date().toISOString(),
          error,
        },
        { onConflict: 'provider_event_id' }
      )
    if (logErr) {
      console.warn('[webhook] webhook_events log failed:', logErr.message)
    }
  } catch (err) {
    console.warn(
      '[webhook] webhook_events log threw:',
      err instanceof Error ? err.message : err
    )
  }
}

async function processMessage(
  message: WhatsAppMessage,
  contact: { profile: { name: string }; wa_id: string },
  config: { user_id: string; business_id: string; phone_number_id: string },
  accessToken: string
) {
  const userId = config.user_id
  const senderPhone = normalizePhone(message.from)
  const contactName = contact.profile.name

  // Find or create contact
  const contactOutcome = await findOrCreateContact(
    userId,
    config.business_id,
    senderPhone,
    contactName
  )
  if (!contactOutcome) return
  const contactRecord = contactOutcome.contact

  // Find or create conversation
  const conversation = await findOrCreateConversation(
    userId,
    config.business_id,
    contactRecord.id
  )
  if (!conversation) return

  // Reactions short-circuit here — they aren't messages. We never insert
  // into `messages`, never bump unread_count, never update last_message_text.
  // Done before parseMessageContent so the media-URL fetch is skipped.
  if (message.type === 'reaction') {
    await handleReaction(message, conversation.id, contactRecord.id)
    return
  }

  // Parse message content based on type
  const { contentText, mediaUrl, mediaType, interactiveReplyId } =
    await parseMessageContent(message, accessToken)

  // Resolve swipe-reply context if present. A missing parent is fine —
  // we just store NULL and the UI renders the message without a quote.
  let replyToInternalId: string | null = null
  if (message.context?.id) {
    replyToInternalId = await lookupInternalIdByMetaId(
      message.context.id,
      conversation.id
    )
    if (!replyToInternalId) {
      console.warn(
        '[webhook] reply context parent not found:',
        message.context.id
      )
    }
  }

  // `mediaType` is intentionally unused — the schema has no media_type
  // column; the MIME type is only used to construct the proxy URL during
  // parseMessageContent. Silence the unused-var warning:
  void mediaType

  // Map incoming WhatsApp types that aren't in CONTENT_TYPE_ALLOWLIST to
  // the closest allowed value so the INSERT doesn't fail with a
  // constraint error.
  const contentType = CONTENT_TYPE_ALLOWLIST.has(message.type)
    ? message.type
    : message.type === 'sticker'
      ? 'image'   // stickers are images
      : message.type === 'button'
        ? 'interactive'   // same semantic as an interactive button tap (T8)
        : 'text'    // reaction, unknown → text fallback

  // Determine whether this is the contact's very first inbound message
  // BEFORE we insert, so the count is accurate. Covers the case where
  // the contact row already exists (manual add / CSV import) but they've
  // never messaged us before — which new_contact_created wouldn't catch.
  const { count: priorCustomerMsgCount } = await supabaseAdmin()
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversation.id)
    .eq('sender_type', 'customer')
  const isFirstInboundMessage = (priorCustomerMsgCount ?? 0) === 0

  // Insert via insert_inbound_message() (migration 014, business_id
  // param added in migration 035) — an INSERT ... ON CONFLICT
  // (message_id) DO NOTHING under the hood, so a Meta-redelivered
  // webhook for a message we already have never creates a second
  // row. `inserted` comes back NULL (every field) when the conflict
  // branch fired. business_id comes straight from `config` — the
  // webhook already resolved it via resolveBusinessForPhoneNumber,
  // nothing new to look up.
  const { data: inserted, error: msgError } = await supabaseAdmin().rpc(
    'insert_inbound_message',
    {
      p_conversation_id: conversation.id,
      p_content_type: contentType,
      p_content_text: contentText,
      p_media_url: mediaUrl,
      p_message_id: message.id,
      p_created_at: new Date(parseInt(message.timestamp) * 1000).toISOString(),
      p_reply_to_message_id: replyToInternalId,
      p_interactive_reply_id: interactiveReplyId,
      p_business_id: config.business_id,
    }
  )

  if (msgError) {
    console.error('Error inserting message:', msgError)
    await logWebhookEvent(userId, message.id, msgError.message)
    return
  }

  if (!inserted?.id) {
    // Duplicate delivery of a message we've already processed — ack
    // and stop here. No conversation update, no flows/automations
    // dispatch below: all of that already ran on the first delivery,
    // and re-running it would double-count unread_count and re-fire
    // triggers for content the customer only sent once. Any future
    // consent keyword handling (STOP/YES) belongs after this guard
    // for the same reason.
    console.log('[webhook] duplicate inbound message ignored:', message.id)
    await logWebhookEvent(userId, message.id, null)
    return
  }

  await logWebhookEvent(userId, message.id, null)

  // Update conversation
  const { error: convError } = await supabaseAdmin()
    .from('conversations')
    .update({
      last_message_text: contentText || `[${message.type}]`,
      last_message_at: new Date().toISOString(),
      unread_count: (conversation.unread_count || 0) + 1,
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversation.id)

  if (convError) {
    console.error('Error updating conversation:', convError)
  }

  // If this contact was a recent broadcast recipient, flag the reply
  // so the broadcast's `replied_count` advances (via the aggregate
  // trigger installed in migration 003).
  await flagBroadcastReplyIfAny(userId, contactRecord.id)

  // ============================================================
  // Quick-reply button actions on broadcasts (T8) — "Claim offer" /
  // "Book site visit" / "Get details" / "Send price list". Checked
  // before the consent-keyword block for the same reason reactions
  // are: a button payload like "BTN:claim_offer:<uuid>" is a
  // structured id, not customer-typed text, and must never be
  // misread as a STOP/START keyword or a flow-menu reply. Also why
  // this returns unconditionally once `handled` — a button tap isn't
  // a fresh trigger for automations/flows to additionally process.
  // ============================================================
  if (message.type === 'button' && message.button?.payload) {
    // Language is detected from the contact's last customer-typed
    // message, not the button tap itself — the tap has no free text
    // of its own, only the button's (template-fixed) label.
    const { data: lastCustomerMsg } = await supabaseAdmin()
      .from('messages')
      .select('content_text')
      .eq('conversation_id', conversation.id)
      .eq('sender_type', 'customer')
      .neq('id', inserted.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    const lang = detectReplyLanguage(lastCustomerMsg?.content_text ?? '')
    const businessName = await resolveBusinessName(supabaseAdmin(), config)

    const result = await handleButtonTap({
      db: supabaseAdmin(),
      userId,
      contactId: contactRecord.id,
      conversationId: conversation.id,
      contact: contactRecord,
      businessName,
      payload: message.button.payload,
      lang,
    })
    if (result.handled) return
    // else: a malformed/foreign payload — fall through to normal handling.
  }

  // ============================================================
  // Watnest's own guided prospect flow (STATUS.md pending item 1) —
  // a tap on a button/list row THIS flow sent (id prefixed "PF:"):
  // language -> role -> business type -> demo-or-talk. Checked right
  // after the template-button tap above and before anything else —
  // same reasoning: a structured reply id, not customer-typed text,
  // must never be misread as a STOP/opt-in keyword. Only wired on the
  // Watnest Demo business number.
  // ============================================================
  if (isDemoBusiness(config.business_id) && message.type === 'interactive' && interactiveReplyId?.startsWith('PF:')) {
    const prospectResult = await handleProspectReply({
      db: supabaseAdmin(),
      userId,
      businessId: config.business_id,
      contactId: contactRecord.id,
      conversationId: conversation.id,
      contact: contactRecord,
      replyId: interactiveReplyId,
    })
    if (prospectResult.handled) return
    // else: not a reply id for the step the lead is currently at — fall through.
  }

  // ============================================================
  // Demo catalog flow (docs/phase0/DEMO_CATALOG_FLOW.md) — a tap on
  // a button/list row the catalog module itself sent (id prefixed
  // "CAT:"). Checked right after the prospect flow's own structured
  // ids, same reasoning: not customer-typed text, must never be
  // misread as a STOP/opt-in keyword. Demo business only for now.
  // ============================================================
  if (isDemoBusiness(config.business_id) && message.type === 'interactive' && interactiveReplyId?.startsWith('CAT:')) {
    // STATUS.md pending item 1: if this is the prospect's FIRST
    // catalog action since Step 7 started, Step 8's CTA buttons are
    // about to follow immediately — suppress the catalog's own
    // trailing "Interested" buttons so only one interactive message
    // goes out this turn (never two back to back).
    const suppressFollowupButtons = await isAwaitingFirstCatalogAction(
      supabaseAdmin(),
      config.business_id,
      contactRecord.id,
    )
    const catalogResult = await handleCatalogReply({
      db: supabaseAdmin(),
      userId,
      businessId: config.business_id,
      contactId: contactRecord.id,
      conversationId: conversation.id,
      contact: contactRecord,
      replyId: interactiveReplyId,
      suppressFollowupButtons,
    })
    if (catalogResult.handled) {
      if (catalogResult.action) {
        await recordFirstCatalogActionForLead({
          db: supabaseAdmin(),
          userId,
          businessId: config.business_id,
          contactId: contactRecord.id,
          conversationId: conversation.id,
          contact: contactRecord,
          action: catalogResult.action,
        }).catch((err) => console.error('[leads] recordFirstCatalogActionForLead failed:', err))
      }
      return
    }
  }

  // ============================================================
  // Built-in consent keywords (STOP/START, English + Tamil) + QR
  // standee opt-in ("OFFERS #<source>", T4).
  //
  // Checked after T2's duplicate-message guard and the bookkeeping
  // above, but strictly BEFORE any flow or automation dispatch below
  // — a STOP must work regardless of whether the account happens to
  // have a matching keyword_match automation configured, and must
  // never be interpreted as a flow-menu reply.
  //
  // Order: STOP keeps priority (checked and handled first, per spec),
  // then the QR pattern, then T3's plain opt-in fallthrough. A single
  // message can't match more than one of these three — "OFFERS
  // #counter" isn't a STOP keyword and bare "OFFERS" never matches
  // the QR regex — so this ordering is belt-and-suspenders rather
  // than load-bearing, but it's what's asked for and it's free.
  // ============================================================
  // `autoReplyAllowed` (P0 Part D's plan gate) is computed once,
  // inside the `if (contentText)` block below for a text/interactive
  // inbound, or lazily at the bottom for a non-text one. `null` means
  // "not computed yet" — never reset back to null once set.
  // `flowDispatchedForThisMessage` records whether the flow-precedence
  // block below already gave dispatchInboundToFlows a chance for this
  // inbound, so the bottom block never calls it a second time.
  let autoReplyAllowed: boolean | null = null
  let flowDispatchedForThisMessage = false
  if (contentText) {
    // Computed up front (instead of right before the opt_out branch
    // below, where this used to live) so STOP always wins over the
    // prospect flow's own structured checks — including while a free-
    // text step (name/business name/area) is open, which would
    // otherwise swallow "STOP" as if it were the literal answer.
    const consentSettings = await resolveConsentSettings(supabaseAdmin(), config.business_id)
    const consentClassification = classifyConsentKeyword(contentText, consentSettings.keywords)

    // Suspended/archived business: every reply below this point stops
    // (prospect flow, catalog, greeting, QR/keyword opt-in, flows,
    // automations) — EXCEPT the opt_out (STOP) branch further down,
    // which must always work regardless of business status. The
    // message itself is already stored above this block either way —
    // only outbound replies are gated here.
    if (consentClassification !== 'opt_out' && !(await assertBusinessActive(supabaseAdmin(), config.business_id))) {
      return
    }

    // "START" restarts the whole guided prospect flow from Step 2
    // (language) — checked first, before anything could misread it as
    // a STOP/opt-in keyword. Demo business only.
    if (isDemoBusiness(config.business_id) && consentClassification !== 'opt_out' && START_KEYWORD_RE.test(contentText.trim())) {
      const restartResult = await restartProspectFlow({
        db: supabaseAdmin(),
        userId,
        businessId: config.business_id,
        contactId: contactRecord.id,
        conversationId: conversation.id,
        contact: contactRecord,
      })
      if (restartResult.handled) return
    }

    // "Demo" restarts the guided flow immediately for a lead that's
    // already closed out ('done') or sitting at the post-closure
    // "see demo again / talk to team?" prompt — a no-op for every
    // other lead state, so it never clobbers someone mid-flow who
    // happens to type the word "demo" as a free-text answer.
    if (isDemoBusiness(config.business_id) && consentClassification !== 'opt_out' && DEMO_KEYWORD_RE.test(contentText.trim())) {
      const demoRestartResult = await restartIfReturningDemoKeyword({
        db: supabaseAdmin(),
        userId,
        businessId: config.business_id,
        contactId: contactRecord.id,
        conversationId: conversation.id,
        contact: contactRecord,
      })
      if (demoRestartResult.handled) return
    }

    // The guided prospect flow's free-text answer to "what kind of
    // business or work is it?" (role='other', or 'Other' picked off
    // the Step 5 list) — checked before MENU so it's never misread as
    // a keyword. A no-op for every contact not currently awaiting this
    // specific answer; STOP is excluded explicitly (see above).
    if (isDemoBusiness(config.business_id) && consentClassification !== 'opt_out') {
      const freeTextResult = await handleProspectFreeText({
        db: supabaseAdmin(),
        userId,
        businessId: config.business_id,
        contactId: contactRecord.id,
        conversationId: conversation.id,
        contact: contactRecord,
        text: contentText,
      })
      if (freeTextResult.handled) return
    }

    // Pack-switcher ("switch"/"மாற்று") — HomeButton's own demo
    // number only (businesses.is_demo_number, migration 063). See
    // src/lib/flows/demo-switcher.ts's header for why this needs its
    // own precedence tier instead of a per-pack keyword trigger, and
    // why "switch" was chosen over "menu"/"demo" (both already
    // reserved by other checks in this same function).
    if (consentClassification !== 'opt_out') {
      const { data: demoNumberRow } = await supabaseAdmin()
        .from('businesses')
        .select('is_demo_number')
        .eq('id', config.business_id)
        .maybeSingle()
      if ((demoNumberRow as { is_demo_number?: boolean } | null)?.is_demo_number) {
        const demoSwitchResult = await handleDemoSwitchMessage(supabaseAdmin(), {
          userId,
          businessId: config.business_id,
          contactId: contactRecord.id,
          conversationId: conversation.id,
          message: interactiveReplyId
            ? { kind: 'interactive_reply', replyId: interactiveReplyId }
            : { kind: 'text', text: contentText },
        })
        if (demoSwitchResult.handled) return
      }
    }

    // ============================================================
    // Flow runner gets first refusal over every legacy hardcoded
    // auto-reply below (catalog MENU, QR/keyword opt-in, greeting +
    // demo video, opt-in fallback) — INDUSTRY_FLOW_PACKS.md's
    // precedence rule: at most one responder per inbound message. A
    // contact with an active run, or whose text/button matches an
    // active flow's entry trigger, is handled by the flow and none of
    // the legacy checks below run. Excluded for opt_out/opt_in the
    // same way the restart/demo checks above are — STOP and START are
    // reserved built-in commands and must never be shadowed by a
    // client's own flow trigger (e.g. a keyword trigger literally
    // matching "start") — and gated by the same auto-reply plan check
    // that used to live only at the bottom of this function.
    // ============================================================
    const { data: planRowForFlow } = await supabaseAdmin()
      .from('businesses')
      .select('plan, status, trial_ends_at')
      .eq('id', config.business_id)
      .maybeSingle()
    autoReplyAllowed = planRowForFlow ? canUseAutoReply(planRowForFlow as BusinessPlanContext) : false

    if (
      consentClassification !== 'opt_out' &&
      consentClassification !== 'opt_in' &&
      autoReplyAllowed
    ) {
      flowDispatchedForThisMessage = true
      const flowResult = await dispatchInboundToFlows({
        userId,
        contactId: contactRecord.id,
        conversationId: conversation.id,
        message:
          interactiveReplyId
            ? {
                kind: 'interactive_reply',
                reply_id: interactiveReplyId,
                reply_title: contentText ?? '',
                meta_message_id: message.id,
              }
            : {
                kind: 'text',
                text: contentText ?? message.text?.body ?? '',
                meta_message_id: message.id,
              },
        isFirstInboundMessage,
      })
      if (flowResult.consumed) {
        // Relationship-level triggers still fire even when a flow
        // consumes the message — they're about WHO is messaging, not
        // what they said. Content-level triggers (new_message_received/
        // keyword_match) are suppressed, same as the bottom block used
        // to do — the customer is navigating the bot, not sending a
        // fresh trigger word for automations.
        const relationshipTriggers: ('new_contact_created' | 'first_inbound_message')[] = []
        if (contactOutcome.wasCreated) relationshipTriggers.push('new_contact_created')
        if (isFirstInboundMessage) relationshipTriggers.push('first_inbound_message')
        for (const triggerType of relationshipTriggers) {
          runAutomationsForTrigger({
            userId,
            triggerType,
            contactId: contactRecord.id,
            context: {
              message_text: contentText ?? message.text?.body ?? '',
              conversation_id: conversation.id,
            },
          }).catch((err) => console.error('[automations] dispatch failed:', err))
        }
        return
      }
    }

    // Demo catalog flow: "MENU" / "மெனு" typed at any time jumps back
    // to Step 1/2 of the catalog itself, regardless of whatever else
    // the contact was doing. Checked before opt-in classification for
    // the same reason as the checks above — must never be misread as
    // a keyword; STOP is excluded explicitly (see above).
    if (isDemoBusiness(config.business_id) && consentClassification !== 'opt_out') {
      const menuResult = await handleCatalogText({
        db: supabaseAdmin(),
        userId,
        businessId: config.business_id,
        contactId: contactRecord.id,
        conversationId: conversation.id,
        contact: contactRecord,
        text: contentText,
      })
      if (menuResult.handled) return
    }

    if (consentClassification === 'opt_out') {
      const businessName = await resolveBusinessName(supabaseAdmin(), config)
      await handleConsentKeywordMessage({
        db: supabaseAdmin(),
        classification: 'opt_out',
        userId,
        contactId: contactRecord.id,
        conversationId: conversation.id,
        messageText: contentText,
        businessName,
        replies: consentSettings.replies,
        rawMessageId: message.id,
      })
      return
    }

    const qrMatch = matchQrOptIn(contentText)
    const bareOffers = !qrMatch && isBareOffersKeyword(contentText)

    // qr_tag routing (M1-4 gap-close): "OFFERS #<tag>" no longer
    // trusts whatever tag text the customer typed — it's checked
    // against who, if anyone, has actually registered that tag
    // (consent_settings.qr_tag, globally unique — migration 027).
    //   - owned by THIS business -> normal opt-in + coupon below,
    //     channel=the tag (source='qr').
    //   - owned by a DIFFERENT business -> no opt-in, no coupon; just
    //     point the customer at the right number.
    //   - owned by nobody (unknown tag), or no tag at all (bare
    //     "OFFERS") -> opt in to THIS business anyway, channel=
    //     'keyword' (source='keyword'), same welcome offer.
    if (qrMatch || bareOffers) {
      const tag = qrMatch?.source ?? null
      const tagOwner = tag ? await findQrTagOwner(supabaseAdmin(), tag) : null

      if (tagOwner && tagOwner.businessId !== config.business_id) {
        const text = buildForeignTagReplyText(tagOwner, tag as string)
        await engineSendText({ userId, conversationId: conversation.id, contactId: contactRecord.id, text }).catch(
          (err) => console.error('[qr-tag] foreign-tag reply failed:', err instanceof Error ? err.message : err),
        )
        return
      }

      const ownsTag = tag !== null && tagOwner?.businessId === config.business_id

      // "OFFERS #demo" / "#expo" / "#paper" / "#web" are Watnest's own
      // lead-gen QR sources (standee, flyer, trade-expo badge, website
      // CTA) — routed to the greeting/demo-video + lead-capture
      // sequence instead of the QR module's own welcome-code reply.
      // Gated on demo_business_id (M1-3 item 5 / M1-5 item 3), not
      // consent_settings.qr_tag ownership: these four tags only ever
      // mean "lead for Watnest itself" when they land on the Watnest
      // Demo business's own number. Any other business receiving one
      // of these falls through to the normal unknown/owned-tag coupon
      // handling below.
      if (isDemoBusiness(config.business_id) && isLeadSourceTag(tag)) {
        // No coupon for this source — tag + consent record it as a
        // keyword-sourced demo lead (distinct from a genuine QR
        // shop-discount opt-in, which uses source='qr' below), then run
        // the normal greeting/demo-video sequence.
        await recordDemoProspect(supabaseAdmin(), userId, config.business_id, contactRecord.id, contentText, message.id)
        const greetingResult = await handleGreetingMessage({
          db: supabaseAdmin(),
          userId,
          businessId: config.business_id,
          phoneNumberId: config.phone_number_id,
          contactId: contactRecord.id,
          conversationId: conversation.id,
          contact: contactRecord,
          text: 'demo',
          uploadFromDisk: () => uploadDemoVideoFromDisk(config.phone_number_id, accessToken),
          publicLinkFallback: demoVideoPublicLink(),
          suppressRepeatText: true,
        })
        if (greetingResult.outcome === 'demo_sent') {
          await recordLeadContact({
            db: supabaseAdmin(),
            userId,
            businessId: config.business_id,
            contactId: contactRecord.id,
            conversationId: conversation.id,
            name: contactRecord.name ?? contactName,
            phone: senderPhone,
            sourceTag: tag as LeadSourceTag,
          })
        }
        // "demo_sent" (first contact) and "throttled_repeat" (every
        // later greeting — the video doesn't need to replay) both
        // enter/resume the guided prospect flow at whatever step the
        // lead is currently at (Step 2's language buttons on first
        // contact; the SAME still-pending step on a repeat "hi").
        if (greetingResult.outcome === 'demo_sent' || greetingResult.outcome === 'throttled_repeat') {
          await enterProspectFlow({
            db: supabaseAdmin(),
            userId,
            businessId: config.business_id,
            contactId: contactRecord.id,
            conversationId: conversation.id,
            contact: contactRecord,
          }).catch((err) => console.error('[leads] enterProspectFlow after demo video failed:', err))
        }
        if (greetingResult.handled) return
      }

      const businessName = await resolveBusinessName(supabaseAdmin(), config)
      await handleQrOptInMessage({
        db: supabaseAdmin(),
        userId,
        businessId: config.business_id,
        contactId: contactRecord.id,
        conversationId: conversation.id,
        currentOptInStatus: contactRecord.opt_in_status,
        source: ownsTag ? (tag as string) : 'keyword',
        consentSource: ownsTag ? 'qr' : 'keyword',
        messageText: contentText,
        businessName,
        qrReplies: consentSettings.qrReplies,
        couponAmount: consentSettings.couponAmount,
        couponType: consentSettings.couponType,
        couponValidityDays: consentSettings.couponValidityDays,
        couponPrefix: consentSettings.couponPrefix,
        welcomeOfferEnabled: consentSettings.welcomeOfferEnabled,
        rawMessageId: message.id,
      })
      return
    }

    // Greeting auto-reply + demo video (plain "Hi"/"Hello"/"Demo"/
    // "YES") — checked after the QR patterns above so a QR text never
    // double-matches, before the opt-in fallback below so a bare
    // greeting isn't misread as a generic opt-in keyword.
    const greetingResult = await handleGreetingMessage({
      db: supabaseAdmin(),
      userId,
      businessId: config.business_id,
      phoneNumberId: config.phone_number_id,
      contactId: contactRecord.id,
      conversationId: conversation.id,
      contact: contactRecord,
      text: contentText,
      uploadFromDisk: () => uploadDemoVideoFromDisk(config.phone_number_id, accessToken),
      publicLinkFallback: demoVideoPublicLink(),
      suppressRepeatText: isDemoBusiness(config.business_id),
    })
    if (greetingResult.outcome === 'demo_sent' && isDemoBusiness(config.business_id)) {
      // Plain "hi"/"hello" greeting with no QR tag — still a lead for
      // Watnest itself, just with no source tag to record.
      await recordLeadContact({
        db: supabaseAdmin(),
        userId,
        businessId: config.business_id,
        contactId: contactRecord.id,
        conversationId: conversation.id,
        name: contactRecord.name ?? contactName,
        phone: senderPhone,
        sourceTag: null,
      })
    }
    // "Existing demo video behaviour stays for the first contact; then
    // continue to Step 1" (DEMO_CATALOG_FLOW.md) — "demo_sent" (first
    // contact) and "throttled_repeat" (every later greeting — no need
    // to replay the video) both enter/resume the guided prospect flow
    // instead of the generic "Hi again" text. Demo business only —
    // every other business just gets the plain repeat-greeting reply,
    // unchanged.
    if (
      isDemoBusiness(config.business_id) &&
      (greetingResult.outcome === 'demo_sent' || greetingResult.outcome === 'throttled_repeat')
    ) {
      await enterProspectFlow({
        db: supabaseAdmin(),
        userId,
        businessId: config.business_id,
        contactId: contactRecord.id,
        conversationId: conversation.id,
        contact: contactRecord,
      }).catch((err) => console.error('[leads] enterProspectFlow after demo video failed:', err))
    }
    if (greetingResult.handled) return

    if (consentClassification === 'opt_in') {
      const businessName = await resolveBusinessName(supabaseAdmin(), config)
      await handleConsentKeywordMessage({
        db: supabaseAdmin(),
        classification: 'opt_in',
        userId,
        contactId: contactRecord.id,
        conversationId: conversation.id,
        messageText: contentText,
        businessName,
        replies: consentSettings.replies,
        rawMessageId: message.id,
      })
      return
    }
  }

  // ============================================================
  // Flow runner dispatch for whatever didn't already get a chance
  // above — a non-text inbound (image/location/etc., which the
  // `if (contentText)` block above never runs for) is dispatched here
  // for the first and only time. A text/interactive inbound already
  // went through the flow-precedence block above
  // (`flowDispatchedForThisMessage`); if it's reached this point, that
  // block ran and did NOT consume it (a consuming flow already
  // returned), so it is NOT re-dispatched here.
  //
  // If the runner consumes the message (it either advanced an active
  // run or started a new one), we suppress the `new_message_received`
  // + `keyword_match` automation triggers for this inbound. Customer
  // is navigating the bot menu, not sending a fresh trigger word
  // that should fork into automations.
  //
  // The relationship-level triggers (`new_contact_created`,
  // `first_inbound_message`) still fire even when consumed — those
  // are about WHO is messaging, not what they said.
  //
  // Awaited (not fire-and-forget) because we need the `consumed`
  // result before deciding whether to dispatch automations. The
  // runner has its own try/catch and never throws. Accounts with
  // no active flows take the runner's early-exit "no_match" path
  // basically for free (one indexed SELECT for the active run).
  // ============================================================
  // P0 admin/client management Part D: auto-reply/flow runtime is a
  // smart+ feature (the broadcast plan is manual-reply only, per the
  // pricing table). STOP/START and everything above this point
  // (greeting, catalog, QR/keyword opt-in, demo prospect flow) are
  // untouched — only the two genuinely tenant-configurable auto-reply
  // mechanisms, flows and automations, are gated here.
  if (autoReplyAllowed === null) {
    const { data: planRow } = await supabaseAdmin()
      .from('businesses')
      .select('plan, status, trial_ends_at')
      .eq('id', config.business_id)
      .maybeSingle()
    autoReplyAllowed = planRow ? canUseAutoReply(planRow as BusinessPlanContext) : false
  }

  if (autoReplyAllowed) {
    let flowConsumed = false
    if (!flowDispatchedForThisMessage) {
      const flowResult = await dispatchInboundToFlows({
        userId,
        contactId: contactRecord.id,
        conversationId: conversation.id,
        message:
          interactiveReplyId
            ? {
                kind: 'interactive_reply',
                reply_id: interactiveReplyId,
                reply_title: contentText ?? '',
                meta_message_id: message.id,
              }
            : {
                kind: 'text',
                text: contentText ?? message.text?.body ?? '',
                meta_message_id: message.id,
              },
        isFirstInboundMessage,
      })
      flowConsumed = flowResult.consumed
    }

    // Fire any automations that react to this webhook event. All dispatches
    // run here (not earlier) so the contact, conversation, and inbound
    // message all exist before any step — including send_message — runs.
    // Fire-and-forget: a slow or failing automation must not block the
    // webhook's 200 OK response to Meta.
    const inboundText = contentText ?? message.text?.body ?? ''
    const automationTriggers: (
      | 'new_contact_created'
      | 'first_inbound_message'
      | 'new_message_received'
      | 'keyword_match'
    )[] = []
    // Content-level triggers are suppressed when a flow consumed the
    // message — see the comment block above.
    if (!flowConsumed) {
      automationTriggers.push('new_message_received', 'keyword_match')
    }
    // new_contact_created fires only when the webhook just auto-created the
    // contact row. first_inbound_message fires whenever this is the contact's
    // first-ever customer-sent message — a superset that also catches
    // manually-imported contacts sending for the first time. We dispatch both
    // so users can pick whichever semantic they want; an automation that
    // listens to only one trigger runs only when that trigger matches.
    if (contactOutcome.wasCreated) automationTriggers.unshift('new_contact_created')
    if (isFirstInboundMessage) automationTriggers.unshift('first_inbound_message')
    for (const triggerType of automationTriggers) {
      runAutomationsForTrigger({
        userId,
        triggerType,
        contactId: contactRecord.id,
        context: {
          message_text: inboundText,
          conversation_id: conversation.id,
        },
      }).catch((err) => console.error('[automations] dispatch failed:', err))
    }
  }
}

async function parseMessageContent(
  message: WhatsAppMessage,
  accessToken: string
): Promise<{
  contentText: string | null
  mediaUrl: string | null
  mediaType: string | null
  /**
   * For interactive button / list replies: the stable id of the tapped
   * option (whatever we put on the button when sending). Used by the
   * Flows engine to advance the per-contact run; persisted to
   * `messages.interactive_reply_id` so the inbox bubble can render the
   * tap with the right affordance. Null for everything else.
   */
  interactiveReplyId: string | null
}> {
  // getMediaUrl signature is (mediaId, accessToken) — earlier code had
  // the args swapped, so every verification hit an invalid Meta URL and
  // fell through to the catch block, leaving mediaUrl as null. That's
  // why images showed up as empty bubbles in the inbox.
  const verifyAndBuildUrl = async (
    mediaId: string
  ): Promise<string | null> => {
    try {
      await getMediaUrl({ mediaId, accessToken })
      return `/api/whatsapp/media/${mediaId}`
    } catch (error) {
      console.error(
        `Failed to verify media ${mediaId} with Meta:`,
        error instanceof Error ? error.message : error
      )
      return null
    }
  }

  // Default shape — each case overrides only the fields it cares about.
  // Keeps the new `interactiveReplyId` field DRY across every return site.
  const empty = {
    contentText: null,
    mediaUrl: null,
    mediaType: null,
    interactiveReplyId: null,
  }

  switch (message.type) {
    case 'text':
      return { ...empty, contentText: message.text?.body || null }

    case 'image':
      if (message.image?.id) {
        return {
          ...empty,
          contentText: message.image.caption || null,
          mediaUrl: await verifyAndBuildUrl(message.image.id),
          mediaType: message.image.mime_type,
        }
      }
      return empty

    case 'video':
      if (message.video?.id) {
        return {
          ...empty,
          contentText: message.video.caption || null,
          mediaUrl: await verifyAndBuildUrl(message.video.id),
          mediaType: message.video.mime_type,
        }
      }
      return empty

    case 'document':
      if (message.document?.id) {
        return {
          ...empty,
          contentText:
            message.document.caption || message.document.filename || null,
          mediaUrl: await verifyAndBuildUrl(message.document.id),
          mediaType: message.document.mime_type,
        }
      }
      return empty

    case 'audio':
      if (message.audio?.id) {
        return {
          ...empty,
          mediaUrl: await verifyAndBuildUrl(message.audio.id),
          mediaType: message.audio.mime_type,
        }
      }
      return empty

    case 'sticker':
      // Stickers are images under the hood. Treat them as such so the
      // MessageBubble renders the <img>. The caller maps the DB
      // content_type to 'image' for the CHECK constraint.
      if (message.sticker?.id) {
        return {
          ...empty,
          mediaUrl: await verifyAndBuildUrl(message.sticker.id),
          mediaType: message.sticker.mime_type,
        }
      }
      return empty

    case 'location':
      if (message.location) {
        const loc = message.location
        const locationText = [loc.name, loc.address, `${loc.latitude},${loc.longitude}`]
          .filter(Boolean)
          .join(' - ')
        return { ...empty, contentText: locationText }
      }
      return empty

    case 'reaction':
      return { ...empty, contentText: message.reaction?.emoji || null }

    case 'button':
      // Quick-reply tap on a template message (T8) — reuses
      // interactiveReplyId for the payload, same generic "stable id
      // of whatever reply affordance was tapped" meaning it already
      // has for the `interactive` case below, just a different Meta
      // wire shape. The actual button-action handling (consuming
      // this payload) happens in processMessage, before any flow/
      // automation dispatch.
      return message.button
        ? { ...empty, contentText: message.button.text || null, interactiveReplyId: message.button.payload }
        : { ...empty, contentText: '[Button tap]' }

    case 'interactive': {
      // The customer tapped a reply button or a list row on a message
      // we previously sent. Meta delivers `interactive.button_reply` for
      // 3-button messages and `interactive.list_reply` for list messages.
      // Use the human-readable title as contentText so the inbox bubble
      // renders the tap legibly ("Existing customer"), and stash the
      // stable id separately so the Flows engine can route on it.
      const reply =
        message.interactive?.button_reply ?? message.interactive?.list_reply
      if (reply?.id) {
        return {
          ...empty,
          contentText: reply.title || reply.id,
          interactiveReplyId: reply.id,
        }
      }
      return { ...empty, contentText: '[Interactive reply]' }
    }

    default:
      return {
        ...empty,
        contentText: `[Unsupported message type: ${message.type}]`,
      }
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ContactRow = any

interface ContactOutcome {
  contact: ContactRow
  /** True when this call created the row; drives new_contact_created
   *  automation dispatch in processMessage. */
  wasCreated: boolean
}

async function findOrCreateContact(
  userId: string,
  businessId: string,
  phone: string,
  name: string
): Promise<ContactOutcome | null> {
  // Look up existing contacts for this user
  const { data: contacts, error: contactsError } = await supabaseAdmin()
    .from('contacts')
    .select('*')
    .eq('user_id', userId)

  if (contactsError) {
    console.error('Error fetching contacts:', contactsError)
    return null
  }

  // Use phonesMatch for flexible matching
  const existingContact = contacts?.find((c: ContactRow) => phonesMatch(c.phone, phone))

  if (existingContact) {
    // Update name if it changed
    if (name && name !== existingContact.name) {
      await supabaseAdmin()
        .from('contacts')
        .update({ name, updated_at: new Date().toISOString() })
        .eq('id', existingContact.id)
    }
    return { contact: existingContact, wasCreated: false }
  }

  // Create new contact
  const { data: newContact, error: createError } = await supabaseAdmin()
    .from('contacts')
    .insert({
      user_id: userId,
      business_id: businessId,
      phone,
      name: name || phone,
    })
    .select()
    .single()

  if (createError) {
    console.error('Error creating contact:', createError)
    return null
  }

  return { contact: newContact, wasCreated: true }
}

async function findOrCreateConversation(userId: string, businessId: string, contactId: string) {
  // Look for existing conversation
  const { data: existing, error: findError } = await supabaseAdmin()
    .from('conversations')
    .select('*')
    .eq('user_id', userId)
    .eq('contact_id', contactId)
    .single()

  if (!findError && existing) {
    return existing
  }

  // Create new conversation
  const { data: newConv, error: createError } = await supabaseAdmin()
    .from('conversations')
    .insert({
      user_id: userId,
      business_id: businessId,
      contact_id: contactId,
    })
    .select()
    .single()

  if (createError) {
    console.error('Error creating conversation:', createError)
    return null
  }

  return newConv
}
