/**
 * Meta WhatsApp Cloud API helpers.
 *
 * Every function takes a single options object (named parameters) instead
 * of positional arguments. This was a deliberate choice after the same
 * swapped-args bug was found four times in a row with the positional form
 * (e.g. `(accessToken, phoneNumberId)` vs `(phoneNumberId, accessToken)`).
 * With named params, a typo surfaces immediately as a TypeScript error
 * instead of a runtime rejection from Meta.
 */

const META_API_VERSION = 'v21.0'
const META_API_BASE = `https://graph.facebook.com/${META_API_VERSION}`

export interface MetaSendResult {
  messageId: string
}

export interface MetaPhoneInfo {
  id: string
  display_phone_number: string
  verified_name?: string
  quality_rating?: string
}

interface MetaErrorResponse {
  error?: { message?: string; code?: number; type?: string; error_subcode?: number }
}

/**
 * Thrown by every Meta API call on a non-2xx response. Still a plain
 * Error subclass — `.message` is Meta's human-readable text, so the
 * existing regex-based callers (e.g. isRecipientNotAllowedError) keep
 * working unchanged — but carries the structured httpStatus/code/
 * errorSubcode a caller needs to classify retryable vs permanent
 * failures (see src/lib/broadcasts/retry.ts) without re-parsing text.
 */
export class MetaApiError extends Error {
  readonly httpStatus: number
  readonly code?: number
  readonly errorSubcode?: number

  constructor(message: string, httpStatus: number, code?: number, errorSubcode?: number) {
    super(message)
    this.name = 'MetaApiError'
    this.httpStatus = httpStatus
    this.code = code
    this.errorSubcode = errorSubcode
  }
}

async function throwMetaError(response: Response, fallback: string): Promise<never> {
  let message = fallback
  let code: number | undefined
  let errorSubcode: number | undefined
  try {
    const data = (await response.json()) as MetaErrorResponse
    if (data.error?.message) message = data.error.message
    code = data.error?.code
    errorSubcode = data.error?.error_subcode
  } catch {
    // response body wasn't JSON — keep the fallback
  }
  throw new MetaApiError(message, response.status, code, errorSubcode)
}

// ============================================================
// Phone number / account
// ============================================================

export interface VerifyPhoneNumberArgs {
  phoneNumberId: string
  accessToken: string
}

/**
 * Verify a Meta phone number ID by fetching its public metadata
 * (display_phone_number, verified_name, quality_rating).
 */
export async function verifyPhoneNumber(
  args: VerifyPhoneNumberArgs
): Promise<MetaPhoneInfo> {
  const { phoneNumberId, accessToken } = args
  const url = `${META_API_BASE}/${phoneNumberId}?fields=id,display_phone_number,verified_name,quality_rating`
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
  return response.json()
}

export interface PhoneNumberStatusArgs {
  phoneNumberId: string
  accessToken: string
}

export interface PhoneNumberStatus {
  id: string
  display_phone_number?: string
  verified_name?: string
  /** Display-name approval state, e.g. APPROVED/PENDING_REVIEW. */
  name_status?: string
  quality_rating?: string
  /** Cloud API connection state, e.g. CONNECTED. */
  status?: string
  code_verification_status?: string
  /** Messaging tier, e.g. TIER_1K. */
  whatsapp_business_manager_messaging_limit?: string
  /** CLOUD_API vs ON_PREMISE — webhook diagnostics (STATUS.md open
   *  item 1): a number still on-premise can't receive Cloud API
   *  webhooks at all, a common cause of "no inbound ever arrives". */
  platform_type?: string
  /** Which URL Meta is actually configured to call for this number.
   *  Absent/empty is itself a signal — nothing is configured to call
   *  us. `application` holds the callback URL when set. */
  webhook_configuration?: { application?: string }
}

/**
 * Fetch the full connect/health field set for a phone number — used
 * by the M1-4 "Connect number" flow's validation step and by the
 * Settings page's periodic health refresh. verifyPhoneNumber above is
 * the narrower, older field set still used by the legacy single-
 * account Settings tab; this is the superset the multi-account
 * Connect flow needs.
 */
export async function getPhoneNumberStatus(
  args: PhoneNumberStatusArgs,
): Promise<PhoneNumberStatus> {
  const { phoneNumberId, accessToken } = args
  const fields = [
    'display_phone_number',
    'verified_name',
    'name_status',
    'quality_rating',
    'status',
    'code_verification_status',
    'whatsapp_business_manager_messaging_limit',
    'platform_type',
    'webhook_configuration',
  ].join(',')
  const response = await fetch(`${META_API_BASE}/${phoneNumberId}?fields=${fields}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
  return response.json()
}

export interface RegisterPhoneNumberArgs {
  phoneNumberId: string
  accessToken: string
  pin: string
}

/** POST /{phone_number_id}/register — required once before a newly
 *  shared number can send through the Cloud API. */
export async function registerPhoneNumber(args: RegisterPhoneNumberArgs): Promise<void> {
  const { phoneNumberId, accessToken, pin } = args
  const response = await fetch(`${META_API_BASE}/${phoneNumberId}/register`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ messaging_product: 'whatsapp', pin }),
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
}

export interface SubscribeAppArgs {
  wabaId: string
  accessToken: string
}

/** POST /{waba_id}/subscribed_apps — subscribes our app to this
 *  WABA's webhooks (inbound messages/statuses). */
export async function subscribeApp(args: SubscribeAppArgs): Promise<void> {
  const { wabaId, accessToken } = args
  const response = await fetch(`${META_API_BASE}/${wabaId}/subscribed_apps`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
}

export interface SubscribedApp {
  whatsapp_business_api_data?: { id?: string; name?: string; link?: string }
}

/** GET /{waba_id}/subscribed_apps — webhook diagnostics (STATUS.md
 *  open item 1): lists every app subscribed to this WABA's webhooks,
 *  so the admin debug panel can warn when an app other than ours
 *  (`META_APP_ID`) is also subscribed — the usual cause of inbound
 *  events going to, or being signed by, the wrong app. */
export async function getSubscribedApps(args: SubscribeAppArgs): Promise<SubscribedApp[]> {
  const { wabaId, accessToken } = args
  const response = await fetch(`${META_API_BASE}/${wabaId}/subscribed_apps`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
  const body = (await response.json()) as { data?: SubscribedApp[] }
  return body.data ?? []
}

// ============================================================
// Embedded Signup v4 + Coexistence (STATUS.md open item 3,
// docs/Phase0/COEXISTENCE_EMBEDDED_SIGNUP.md)
// ============================================================

export interface ExchangeEmbeddedSignupCodeArgs {
  code: string
}

/**
 * GET /oauth/access_token — exchanges the short-lived `code` FB.login
 * returned (5-minute TTL per Meta's docs) for the business's own
 * access token. Server-to-server only, never called from the
 * browser. The caller must never log or return this token — it's
 * encrypted into whatsapp_accounts.access_token_encrypted
 * (token_source='business') and nothing else.
 */
export async function exchangeEmbeddedSignupCode(args: ExchangeEmbeddedSignupCodeArgs): Promise<string> {
  const { code } = args
  const appId = process.env.META_APP_ID
  const appSecret = process.env.META_APP_SECRET
  if (!appId || !appSecret) {
    throw new Error('META_APP_ID/META_APP_SECRET are not configured on the server.')
  }
  const url = `${META_API_BASE}/oauth/access_token?client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(appSecret)}&code=${encodeURIComponent(code)}`
  const response = await fetch(url)
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
  const body = (await response.json()) as { access_token?: string }
  if (!body.access_token) {
    throw new Error('Meta did not return an access_token for this code.')
  }
  return body.access_token
}

export interface WabaPhoneNumber {
  id: string
  display_phone_number?: string
  verified_name?: string
}

/** GET /{waba_id}/phone_numbers — used to verify a phone_number_id
 *  the client reported actually belongs to the waba_id they also
 *  reported, with the just-exchanged business token (never the
 *  platform token — ownership must be proven by the business's own
 *  credential, not assumed). */
export async function getWabaPhoneNumbers(args: SubscribeAppArgs): Promise<WabaPhoneNumber[]> {
  const { wabaId, accessToken } = args
  const response = await fetch(`${META_API_BASE}/${wabaId}/phone_numbers`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
  const body = (await response.json()) as { data?: WabaPhoneNumber[] }
  return body.data ?? []
}

export type SmbAppDataSyncType = 'smb_app_state_sync' | 'history'

export interface RequestSmbAppDataSyncArgs {
  phoneNumberId: string
  accessToken: string
  syncType: SmbAppDataSyncType
}

/** POST /{phone_number_id}/smb_app_data — requests a one-time
 *  contacts sync (`smb_app_state_sync`) or chat-history sync
 *  (`history`) for a Coexistence number. Each succeeds only once per
 *  onboarding (within 24h) — a redo needs the client to offboard and
 *  re-run Embedded Signup. A successful response only means Meta
 *  accepted the request; the actual data (or a decline) arrives later
 *  by webhook. */
export async function requestSmbAppDataSync(args: RequestSmbAppDataSyncArgs): Promise<void> {
  const { phoneNumberId, accessToken, syncType } = args
  const response = await fetch(`${META_API_BASE}/${phoneNumberId}/smb_app_data`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ messaging_product: 'whatsapp', sync_type: syncType }),
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
}

/** GET /me — resolves our own platform system user's id, with its
 *  own token (WHATSAPP_SYSTEM_TOKEN). Used only to grant that id
 *  support-tool access on a client's WABA (assignSystemUserToWaba) —
 *  never logged. */
export async function getMe(accessToken: string): Promise<{ id: string }> {
  const response = await fetch(`${META_API_BASE}/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
  return response.json()
}

export interface AssignSystemUserToWabaArgs {
  wabaId: string
  /** The business's own token — granting access on a WABA requires
   *  the grantor's own credential, not the one being granted. */
  accessToken: string
  systemUserId: string
  tasks: string[]
}

/**
 * POST /{waba_id}/assigned_users — grants our platform system user
 * (e.g. 'MANAGE') on a client's WABA, so admin/support tools keep
 * working even if the business's own exchanged token is later
 * revoked. Optional, non-blocking in the embedded-signup flow: a
 * failure here is logged and swallowed by the caller, never a reason
 * to fail the connect.
 */
export async function assignSystemUserToWaba(args: AssignSystemUserToWabaArgs): Promise<void> {
  const { wabaId, accessToken, systemUserId, tasks } = args
  const response = await fetch(`${META_API_BASE}/${wabaId}/assigned_users`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ user: systemUserId, tasks: JSON.stringify(tasks) }),
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
}

// ============================================================
// Sending
// ============================================================

export interface SendTextMessageArgs {
  phoneNumberId: string
  accessToken: string
  to: string
  text: string
  /** Meta's message_id of the message being replied to. Adds a `context` field
   *  so WhatsApp renders the new message as a reply with a quote preview. */
  contextMessageId?: string
}

/**
 * Send a free-form WhatsApp text message.
 * Only works inside the 24-hour customer service window.
 */
export async function sendTextMessage(
  args: SendTextMessageArgs
): Promise<MetaSendResult> {
  const { phoneNumberId, accessToken, to, text, contextMessageId } = args
  const url = `${META_API_BASE}/${phoneNumberId}/messages`
  const body: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'text',
    text: { body: text },
  }
  if (contextMessageId) {
    body.context = { message_id: contextMessageId }
  }
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
  const data = await response.json()
  return { messageId: data.messages[0].id }
}

export interface SendImageMessageArgs {
  phoneNumberId: string
  accessToken: string
  to: string
  /** Public HTTPS link or a Meta media id, same shape as a template
   *  header image (T7). */
  image: { link: string } | { id: string }
  caption?: string
}

/** Send a standalone image message (T8 — resending a broadcast's
 *  attached image alongside a get_details/price_list reply). */
export async function sendImageMessage(args: SendImageMessageArgs): Promise<MetaSendResult> {
  const { phoneNumberId, accessToken, to, image, caption } = args
  const url = `${META_API_BASE}/${phoneNumberId}/messages`
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'image',
      image: caption ? { ...image, caption } : image,
    }),
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
  const data = await response.json()
  return { messageId: data.messages[0].id }
}

export interface SendVideoMessageArgs {
  phoneNumberId: string
  accessToken: string
  to: string
  /** Public HTTPS link or a Meta media id — same shape as sendImageMessage. */
  video: { link: string } | { id: string }
  caption?: string
}

/** Send a standalone video message (greeting/demo-video flow — a
 *  cached Meta media id when available, else a public Storage link). */
export async function sendVideoMessage(args: SendVideoMessageArgs): Promise<MetaSendResult> {
  const { phoneNumberId, accessToken, to, video, caption } = args
  const url = `${META_API_BASE}/${phoneNumberId}/messages`
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'video',
      video: caption ? { ...video, caption } : video,
    }),
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
  const data = await response.json()
  return { messageId: data.messages[0].id }
}

export interface SendDocumentMessageArgs {
  phoneNumberId: string
  accessToken: string
  to: string
  /** Public HTTPS link or a Meta media id — same shape as sendImageMessage. */
  document: { link: string } | { id: string }
  caption?: string
  /** The filename Meta shows in the chat bubble (e.g. "brochure.pdf"). */
  filename?: string
}

/** Send a standalone document message (flow packs' brochure/menu/
 *  price-list sends — INDUSTRY_FLOW_PACKS.md Part C). */
export async function sendDocumentMessage(args: SendDocumentMessageArgs): Promise<MetaSendResult> {
  const { phoneNumberId, accessToken, to, document, caption, filename } = args
  const url = `${META_API_BASE}/${phoneNumberId}/messages`
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'document',
      document: { ...document, ...(caption ? { caption } : {}), ...(filename ? { filename } : {}) },
    }),
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
  const data = await response.json()
  return { messageId: data.messages[0].id }
}

export interface SendLocationMessageArgs {
  phoneNumberId: string
  accessToken: string
  to: string
  latitude: number
  longitude: number
  name?: string
  address?: string
}

/** Send a standalone location message (catalog "Visit shop" action). */
export async function sendLocationMessage(args: SendLocationMessageArgs): Promise<MetaSendResult> {
  const { phoneNumberId, accessToken, to, latitude, longitude, name, address } = args
  const url = `${META_API_BASE}/${phoneNumberId}/messages`
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'location',
      location: {
        latitude,
        longitude,
        ...(name ? { name } : {}),
        ...(address ? { address } : {}),
      },
    }),
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
  const data = await response.json()
  return { messageId: data.messages[0].id }
}

/** Either Meta's own media id (preferred — see uploadMedia below, reused
 *  across every recipient of a broadcast) or a public HTTPS link Meta
 *  fetches itself. Exactly one of the two, matching Meta's own
 *  `image` object shape for a template header parameter. */
export type TemplateHeaderImage = { id: string } | { link: string }

/**
 * One template BUTTON component's dynamic parameter — only needed for
 * a button whose approved template defines a variable (a dynamic URL
 * suffix, or a quick-reply payload distinguishing which button was
 * tapped). A plain static button (e.g. a fixed "Claim offer" quick
 * reply with no variable) needs no button component at all; Meta
 * renders it straight from the approved template definition. `index`
 * is the button's 0-based position among the template's buttons,
 * exactly as Meta numbers them.
 *
 * Plumbing for T8 (button click tracking) — not yet exercised by any
 * caller in T7's image-header broadcasts, which use a static button.
 */
export type TemplateButtonParam =
  | { type: 'url'; index: number; text: string }
  | { type: 'quick_reply'; index: number; payload: string }
  | { type: 'copy_code'; index: number; code: string }

export interface BuildTemplateComponentsArgs {
  headerImage?: TemplateHeaderImage
  /** Body `{{n}}` values, in order — same meaning as the old `params`. */
  bodyParams?: string[]
  buttons?: TemplateButtonParam[]
}

/**
 * Builds the Cloud API `template.components` array. Pulled out of
 * sendTemplateMessage as its own pure function specifically so it's
 * unit-testable without a network mock — see meta-api.test.ts.
 * https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-message-templates
 */
export function buildTemplateComponents(
  args: BuildTemplateComponentsArgs
): Record<string, unknown>[] {
  const components: Record<string, unknown>[] = []

  if (args.headerImage) {
    components.push({
      type: 'header',
      parameters: [{ type: 'image', image: args.headerImage }],
    })
  }

  if (args.bodyParams && args.bodyParams.length > 0) {
    components.push({
      type: 'body',
      parameters: args.bodyParams.map((p) => ({ type: 'text', text: String(p) })),
    })
  }

  for (const button of args.buttons ?? []) {
    const parameters =
      button.type === 'url'
        ? [{ type: 'text', text: button.text }]
        : button.type === 'quick_reply'
          ? [{ type: 'payload', payload: button.payload }]
          : [{ type: 'coupon_code', coupon_code: button.code }]
    components.push({
      type: 'button',
      sub_type: button.type,
      index: String(button.index),
      parameters,
    })
  }

  return components
}

export interface SendTemplateMessageArgs {
  phoneNumberId: string
  accessToken: string
  to: string
  templateName: string
  language?: string
  /** Body `{{n}}` values, in order. Unchanged from before T7. */
  params?: string[]
  /** Set when the template's header_type is 'image' (T7). */
  headerImage?: TemplateHeaderImage
  /** Only for a button whose template defines a dynamic parameter —
   *  see TemplateButtonParam's docstring. */
  buttons?: TemplateButtonParam[]
  /** Meta's message_id of the message being replied to. */
  contextMessageId?: string
}

/**
 * Send a pre-approved WhatsApp message template. Required outside
 * the 24-hour window and for any first-touch messaging.
 */
export async function sendTemplateMessage(
  args: SendTemplateMessageArgs
): Promise<MetaSendResult> {
  const {
    phoneNumberId,
    accessToken,
    to,
    templateName,
    language = 'en_US',
    params,
    headerImage,
    buttons,
    contextMessageId,
  } = args
  const url = `${META_API_BASE}/${phoneNumberId}/messages`

  const components = buildTemplateComponents({ headerImage, bodyParams: params, buttons })
  const template: Record<string, unknown> = {
    name: templateName,
    language: { code: language },
  }
  if (components.length > 0) {
    template.components = components
  }

  const body: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'template',
    template,
  }
  if (contextMessageId) {
    body.context = { message_id: contextMessageId }
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
  const data = await response.json()
  return { messageId: data.messages[0].id }
}

export interface UploadMediaArgs {
  phoneNumberId: string
  accessToken: string
  /** Raw file bytes. */
  buffer: Buffer
  mimeType: string
  filename: string
}

export interface UploadMediaResult {
  mediaId: string
}

/**
 * Upload a file to Meta once, getting back a media id that can be
 * reused as a template header image parameter for every recipient of
 * a broadcast (T7) — avoids Meta re-fetching an external link per
 * recipient, and avoids depending on our own Storage bucket's uptime
 * for every single send.
 * https://developers.facebook.com/docs/whatsapp/cloud-api/reference/media
 */
export async function uploadMedia(args: UploadMediaArgs): Promise<UploadMediaResult> {
  const { phoneNumberId, accessToken, buffer, mimeType, filename } = args
  const url = `${META_API_BASE}/${phoneNumberId}/media`

  const form = new FormData()
  form.append('messaging_product', 'whatsapp')
  form.append('type', mimeType)
  form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType }), filename)

  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
  const data = await response.json()
  if (!data.id) throw new Error('Meta media upload response had no id')
  return { mediaId: data.id as string }
}

// ============================================================
// Reactions
// ============================================================

export interface SendReactionMessageArgs {
  phoneNumberId: string
  accessToken: string
  to: string
  /** Meta's message_id of the message being reacted to. */
  targetMessageId: string
  /** Single emoji, or empty string to remove an existing reaction. */
  emoji: string
}

/**
 * Send a reaction (or removal) to a previously-exchanged message.
 * Empty `emoji` removes the reaction per Meta's spec.
 */
export async function sendReactionMessage(
  args: SendReactionMessageArgs
): Promise<MetaSendResult> {
  const { phoneNumberId, accessToken, to, targetMessageId, emoji } = args
  const url = `${META_API_BASE}/${phoneNumberId}/messages`
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'reaction',
      reaction: { message_id: targetMessageId, emoji },
    }),
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
  const data = await response.json()
  return { messageId: data.messages[0].id }
}

// ============================================================
// Interactive (button replies + list messages)
// ============================================================
//
// Meta's two flavours of interactive message — used by the Flows
// engine to drive scripted chatbot menus. Caller passes plain
// JS values; helpers shape the Meta payload and enforce Meta's
// limits BEFORE the network call so the failure mode is a
// developer-facing error rather than a customer-facing one.

/**
 * Meta limits for interactive messages, hard-coded so violations
 * fail at build/save time rather than as a 400 from the Meta API
 * mid-conversation. See:
 *   https://developers.facebook.com/docs/whatsapp/cloud-api/messages/interactive-reply-buttons-messages
 *   https://developers.facebook.com/docs/whatsapp/cloud-api/messages/interactive-list-messages
 */
export const INTERACTIVE_LIMITS = {
  maxButtons: 3,
  buttonTitleMaxLength: 20,
  maxListSections: 10,
  maxListRowsTotal: 10,
  listRowTitleMaxLength: 24,
  listRowDescriptionMaxLength: 72,
  bodyMaxLength: 1024,
  footerMaxLength: 60,
  headerTextMaxLength: 60,
} as const

export interface InteractiveButton {
  /** Stable id sent back in the webhook when tapped (≤ 256 chars). */
  id: string
  /** Visible label (≤ 20 chars per Meta). */
  title: string
}

export interface SendInteractiveButtonsArgs {
  phoneNumberId: string
  accessToken: string
  to: string
  /** The body text — what the customer reads above the buttons. */
  bodyText: string
  /** Optional plain-text header (≤ 60 chars). Mutually exclusive with
   *  headerImage — an image header leaves no room for a text one. */
  headerText?: string
  /**
   * Optional image header — renders the photo, body text, and buttons
   * as ONE message bubble (a "product card"), instead of a separate
   * image message followed by a buttons message. Use this over a
   * separate sendImageMessage + sendInteractiveButtons pair whenever
   * the two need to land together: Meta can deliver a plain image
   * message slower than a lightweight interactive one sent right
   * after it (the image needs fetching/transcoding first), so two
   * separate sends can visibly arrive out of order on the customer's
   * phone even though they were submitted in order.
   */
  headerImage?: { link: string } | { id: string }
  /** Optional grey footer line under the buttons (≤ 60 chars). */
  footerText?: string
  /** 1–3 buttons. Validated against Meta's limits before sending. */
  buttons: InteractiveButton[]
  /** Meta's message_id of the message being replied to (quote preview). */
  contextMessageId?: string
}

/**
 * Send an interactive message with up to 3 inline reply buttons. The
 * customer taps one and Meta delivers a webhook with
 * `messages[0].interactive.button_reply.id` set to the matching button.id.
 *
 * Validation throws BEFORE the network call so misconfigured flows
 * fail at save time, not during a live conversation.
 */
export async function sendInteractiveButtons(
  args: SendInteractiveButtonsArgs
): Promise<MetaSendResult> {
  const {
    phoneNumberId, accessToken, to,
    bodyText, headerText, headerImage, footerText, buttons, contextMessageId,
  } = args
  validateInteractiveBody(bodyText)
  validateInteractiveHeaderFooter(headerImage ? undefined : headerText, footerText)
  if (buttons.length < 1 || buttons.length > INTERACTIVE_LIMITS.maxButtons) {
    throw new Error(
      `Interactive button message requires 1-${INTERACTIVE_LIMITS.maxButtons} buttons (got ${buttons.length}).`
    )
  }
  for (const btn of buttons) {
    if (!btn.id) throw new Error('Interactive button missing id.')
    if (!btn.title) throw new Error(`Interactive button "${btn.id}" missing title.`)
    if (btn.title.length > INTERACTIVE_LIMITS.buttonTitleMaxLength) {
      throw new Error(
        `Interactive button title "${btn.title}" exceeds ${INTERACTIVE_LIMITS.buttonTitleMaxLength} chars.`
      )
    }
  }

  const interactive: Record<string, unknown> = {
    type: 'button',
    body: { text: bodyText },
    action: {
      buttons: buttons.map((b) => ({
        type: 'reply',
        reply: { id: b.id, title: b.title },
      })),
    },
  }
  if (headerImage) interactive.header = { type: 'image', image: headerImage }
  else if (headerText) interactive.header = { type: 'text', text: headerText }
  if (footerText) interactive.footer = { text: footerText }

  const body: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'interactive',
    interactive,
  }
  if (contextMessageId) body.context = { message_id: contextMessageId }

  const url = `${META_API_BASE}/${phoneNumberId}/messages`
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
  const data = await response.json()
  return { messageId: data.messages[0].id }
}

export interface InteractiveListRow {
  /** Stable id sent back in the webhook when tapped (≤ 200 chars). */
  id: string
  /** Visible row title (≤ 24 chars per Meta). */
  title: string
  /** Optional secondary line shown under the title (≤ 72 chars). */
  description?: string
}

export interface InteractiveListSection {
  /** Optional section header shown above its rows. */
  title?: string
  rows: InteractiveListRow[]
}

export interface SendInteractiveListArgs {
  phoneNumberId: string
  accessToken: string
  to: string
  bodyText: string
  /** Label of the tap-to-expand button on the message bubble. */
  buttonLabel: string
  headerText?: string
  footerText?: string
  /**
   * 1–10 rows TOTAL across all sections. Meta caps the *total*, not
   * per-section. Validation enforces this before send.
   */
  sections: InteractiveListSection[]
  contextMessageId?: string
}

/**
 * Send an interactive message with a tap-to-expand list of selectable
 * rows. Use when there are more options than the 3-button limit allows.
 * Webhook arrives with `messages[0].interactive.list_reply.id` set to
 * the matching row.id.
 */
export async function sendInteractiveList(
  args: SendInteractiveListArgs
): Promise<MetaSendResult> {
  const {
    phoneNumberId, accessToken, to,
    bodyText, buttonLabel, headerText, footerText, sections, contextMessageId,
  } = args
  validateInteractiveBody(bodyText)
  validateInteractiveHeaderFooter(headerText, footerText)
  if (!buttonLabel) throw new Error('Interactive list requires a buttonLabel.')
  if (buttonLabel.length > INTERACTIVE_LIMITS.buttonTitleMaxLength) {
    throw new Error(
      `Interactive list buttonLabel "${buttonLabel}" exceeds ${INTERACTIVE_LIMITS.buttonTitleMaxLength} chars.`
    )
  }
  if (sections.length < 1 || sections.length > INTERACTIVE_LIMITS.maxListSections) {
    throw new Error(
      `Interactive list requires 1-${INTERACTIVE_LIMITS.maxListSections} sections (got ${sections.length}).`
    )
  }
  const totalRows = sections.reduce((sum, s) => sum + s.rows.length, 0)
  if (totalRows < 1 || totalRows > INTERACTIVE_LIMITS.maxListRowsTotal) {
    throw new Error(
      `Interactive list requires 1-${INTERACTIVE_LIMITS.maxListRowsTotal} rows total across all sections (got ${totalRows}).`
    )
  }
  const seenIds = new Set<string>()
  for (const section of sections) {
    for (const row of section.rows) {
      if (!row.id) throw new Error('Interactive list row missing id.')
      if (seenIds.has(row.id)) {
        throw new Error(`Interactive list has duplicate row id "${row.id}".`)
      }
      seenIds.add(row.id)
      if (!row.title) throw new Error(`Interactive list row "${row.id}" missing title.`)
      if (row.title.length > INTERACTIVE_LIMITS.listRowTitleMaxLength) {
        throw new Error(
          `Interactive list row title "${row.title}" exceeds ${INTERACTIVE_LIMITS.listRowTitleMaxLength} chars.`
        )
      }
      if (
        row.description &&
        row.description.length > INTERACTIVE_LIMITS.listRowDescriptionMaxLength
      ) {
        throw new Error(
          `Interactive list row description for "${row.id}" exceeds ${INTERACTIVE_LIMITS.listRowDescriptionMaxLength} chars.`
        )
      }
    }
  }

  const interactive: Record<string, unknown> = {
    type: 'list',
    body: { text: bodyText },
    action: {
      button: buttonLabel,
      sections: sections.map((s) => ({
        ...(s.title ? { title: s.title } : {}),
        rows: s.rows.map((r) => ({
          id: r.id,
          title: r.title,
          ...(r.description ? { description: r.description } : {}),
        })),
      })),
    },
  }
  if (headerText) interactive.header = { type: 'text', text: headerText }
  if (footerText) interactive.footer = { text: footerText }

  const body: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'interactive',
    interactive,
  }
  if (contextMessageId) body.context = { message_id: contextMessageId }

  const url = `${META_API_BASE}/${phoneNumberId}/messages`
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`)
  }
  const data = await response.json()
  return { messageId: data.messages[0].id }
}

function validateInteractiveBody(bodyText: string): void {
  if (!bodyText) throw new Error('Interactive message requires bodyText.')
  if (bodyText.length > INTERACTIVE_LIMITS.bodyMaxLength) {
    throw new Error(
      `Interactive bodyText exceeds ${INTERACTIVE_LIMITS.bodyMaxLength} chars.`
    )
  }
}

function validateInteractiveHeaderFooter(
  headerText: string | undefined,
  footerText: string | undefined,
): void {
  if (headerText && headerText.length > INTERACTIVE_LIMITS.headerTextMaxLength) {
    throw new Error(
      `Interactive headerText exceeds ${INTERACTIVE_LIMITS.headerTextMaxLength} chars.`
    )
  }
  if (footerText && footerText.length > INTERACTIVE_LIMITS.footerMaxLength) {
    throw new Error(
      `Interactive footerText exceeds ${INTERACTIVE_LIMITS.footerMaxLength} chars.`
    )
  }
}

// ============================================================
// Media
// ============================================================

export interface GetMediaUrlArgs {
  mediaId: string
  accessToken: string
}

/**
 * Resolve a media ID to Meta's (short-lived, authenticated) CDN URL
 * plus the MIME type. Step one of the media-proxy flow.
 */
export async function getMediaUrl(
  args: GetMediaUrlArgs
): Promise<{ url: string; mimeType: string }> {
  const { mediaId, accessToken } = args
  const response = await fetch(`${META_API_BASE}/${mediaId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) {
    await throwMetaError(response, `Media fetch failed: ${response.status}`)
  }
  const data = await response.json()
  if (!data.url) throw new Error('Media URL not found in Meta response')
  return { url: data.url, mimeType: data.mime_type || 'application/octet-stream' }
}

export interface DownloadMediaArgs {
  downloadUrl: string
  accessToken: string
}

/**
 * Fetch the binary bytes for a media URL obtained from getMediaUrl.
 * Step two of the media-proxy flow.
 */
export async function downloadMedia(
  args: DownloadMediaArgs
): Promise<{ buffer: Buffer; contentType: string }> {
  const { downloadUrl, accessToken } = args
  const response = await fetch(downloadUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) {
    throw new Error(`Media download failed: ${response.status}`)
  }
  const contentType =
    response.headers.get('content-type') || 'application/octet-stream'
  const buffer = Buffer.from(await response.arrayBuffer())
  return { buffer, contentType }
}
