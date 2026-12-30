import {
  sendTextMessage,
  sendTemplateMessage,
  sendImageMessage,
  sendVideoMessage,
  sendDocumentMessage,
  sendInteractiveList,
  sendInteractiveButtons,
  sendLocationMessage,
  type InteractiveListSection,
  type InteractiveButton,
} from '@/lib/whatsapp/meta-api'
import { sendTemplateWithFallbacks } from '@/lib/broadcasts/template-send'
import { getWhatsAppClient, getBusinessIdForUser } from '@/lib/whatsapp/account-resolver'
import {
  sanitizePhoneForMeta,
  isValidE164,
  phoneVariants,
  isRecipientNotAllowedError,
} from '@/lib/whatsapp/phone-utils'
import { supabaseAdmin } from './admin-client'

// ------------------------------------------------------------
// Automation-side Meta sender.
//
// Mirrors the logic in src/app/api/whatsapp/send/route.ts but uses
// the service-role client (engine has no cookies) and accepts the
// user / conversation / contact identifiers the engine already has
// on hand. Kept here (rather than refactoring the user-facing send
// route) to avoid risk to the working manual-send path — they can
// converge in a later refactor.
// ------------------------------------------------------------

interface SendTextArgs {
  userId: string
  conversationId: string
  contactId: string
  text: string
}

interface SendTemplateArgs {
  userId: string
  conversationId: string
  contactId: string
  templateName: string
  language?: string
  params?: string[]
}

interface SendImageArgs {
  userId: string
  conversationId: string
  contactId: string
  /** Public HTTPS link — e.g. a broadcast's header_image_url (T8). */
  imageUrl: string
  caption?: string
}

interface SendVideoArgs {
  userId: string
  conversationId: string
  contactId: string
  /** A cached Meta media id (preferred) or a public HTTPS link (fallback). */
  video: { id: string } | { link: string }
  caption?: string
}

interface SendDocumentArgs {
  userId: string
  conversationId: string
  contactId: string
  /** A cached Meta media id (preferred) or a public HTTPS link (fallback). */
  document: { id: string } | { link: string }
  caption?: string
  filename?: string
}

interface SendInteractiveListArgs {
  userId: string
  conversationId: string
  contactId: string
  bodyText: string
  buttonLabel: string
  sections: InteractiveListSection[]
}

interface SendInteractiveButtonsArgs {
  userId: string
  conversationId: string
  contactId: string
  bodyText: string
  buttons: InteractiveButton[]
  /** Public HTTPS link — combines photo + body + buttons into one
   *  message bubble (see meta-api.ts's SendInteractiveButtonsArgs). */
  headerImageUrl?: string
}

interface SendLocationArgs {
  userId: string
  conversationId: string
  contactId: string
  latitude: number
  longitude: number
  name?: string
  address?: string
}

export async function engineSendText(args: SendTextArgs): Promise<{ whatsapp_message_id: string }> {
  return sendViaMeta({ ...args, kind: 'text' })
}

export async function engineSendTemplate(
  args: SendTemplateArgs,
): Promise<{ whatsapp_message_id: string }> {
  return sendViaMeta({ ...args, kind: 'template' })
}

export async function engineSendImage(
  args: SendImageArgs,
): Promise<{ whatsapp_message_id: string }> {
  return sendViaMeta({ ...args, kind: 'image' })
}

export async function engineSendVideo(
  args: SendVideoArgs,
): Promise<{ whatsapp_message_id: string }> {
  return sendViaMeta({ ...args, kind: 'video' })
}

export async function engineSendDocument(
  args: SendDocumentArgs,
): Promise<{ whatsapp_message_id: string }> {
  return sendViaMeta({ ...args, kind: 'document' })
}

export async function engineSendInteractiveList(
  args: SendInteractiveListArgs,
): Promise<{ whatsapp_message_id: string }> {
  return sendViaMeta({ ...args, kind: 'interactive_list' })
}

export async function engineSendInteractiveButtons(
  args: SendInteractiveButtonsArgs,
): Promise<{ whatsapp_message_id: string }> {
  return sendViaMeta({ ...args, kind: 'interactive_buttons' })
}

export async function engineSendLocation(
  args: SendLocationArgs,
): Promise<{ whatsapp_message_id: string }> {
  return sendViaMeta({ ...args, kind: 'location' })
}

type SendInput =
  | (SendTextArgs & { kind: 'text' })
  | (SendTemplateArgs & { kind: 'template' })
  | (SendImageArgs & { kind: 'image' })
  | (SendVideoArgs & { kind: 'video' })
  | (SendDocumentArgs & { kind: 'document' })
  | (SendInteractiveListArgs & { kind: 'interactive_list' })
  | (SendInteractiveButtonsArgs & { kind: 'interactive_buttons' })
  | (SendLocationArgs & { kind: 'location' })

async function sendViaMeta(input: SendInput): Promise<{ whatsapp_message_id: string }> {
  const db = supabaseAdmin()

  // Scope the contact lookup by user_id. The engine uses the
  // service-role client (bypassing RLS), and the public
  // /api/automations/engine endpoint accepts contact_id from the
  // request body — without this filter, an authenticated user could
  // fire their own automations against another tenant's contact UUID
  // and send via their own WhatsApp config to that contact's phone.
  // Practical risk is low (UUIDs are unguessable) but the check is
  // cheap defense-in-depth.
  const { data: contact, error: contactErr } = await db
    .from('contacts')
    .select('id, phone')
    .eq('id', input.contactId)
    .eq('user_id', input.userId)
    .maybeSingle()
  if (contactErr || !contact?.phone) {
    throw new Error('contact not found for this user')
  }

  const sanitized = sanitizePhoneForMeta(contact.phone)
  if (!isValidE164(sanitized)) {
    throw new Error(`contact phone invalid: ${contact.phone}`)
  }

  // Phase 1 — never a direct whatsapp_config lookup here; a business
  // can own multiple WhatsApp numbers, so this is the only place a
  // token is resolved (see src/lib/whatsapp/account-resolver.ts).
  const businessId = await getBusinessIdForUser(db, input.userId)
  const client = await getWhatsAppClient(db, { businessId })
  const accessToken = client.token

  const attempt = async (phone: string): Promise<string> => {
    if (input.kind === 'template') {
      // T7 follow-up: fall back to 'en' once if the requested
      // language has no approved template variant.
      const r = await sendTemplateWithFallbacks(
        {
          phoneNumberId: client.phoneNumberId,
          accessToken,
          to: phone,
          templateName: input.templateName,
          language: input.language,
          params: input.params,
        },
        { send: sendTemplateMessage },
      )
      return r.messageId
    }
    if (input.kind === 'image') {
      const r = await sendImageMessage({
        phoneNumberId: client.phoneNumberId,
        accessToken,
        to: phone,
        image: { link: input.imageUrl },
        caption: input.caption,
      })
      return r.messageId
    }
    if (input.kind === 'video') {
      const r = await sendVideoMessage({
        phoneNumberId: client.phoneNumberId,
        accessToken,
        to: phone,
        video: input.video,
        caption: input.caption,
      })
      return r.messageId
    }
    if (input.kind === 'document') {
      const r = await sendDocumentMessage({
        phoneNumberId: client.phoneNumberId,
        accessToken,
        to: phone,
        document: input.document,
        caption: input.caption,
        filename: input.filename,
      })
      return r.messageId
    }
    if (input.kind === 'interactive_list') {
      const r = await sendInteractiveList({
        phoneNumberId: client.phoneNumberId,
        accessToken,
        to: phone,
        bodyText: input.bodyText,
        buttonLabel: input.buttonLabel,
        sections: input.sections,
      })
      return r.messageId
    }
    if (input.kind === 'interactive_buttons') {
      const r = await sendInteractiveButtons({
        phoneNumberId: client.phoneNumberId,
        accessToken,
        to: phone,
        bodyText: input.bodyText,
        buttons: input.buttons,
        headerImage: input.headerImageUrl ? { link: input.headerImageUrl } : undefined,
      })
      return r.messageId
    }
    if (input.kind === 'location') {
      const r = await sendLocationMessage({
        phoneNumberId: client.phoneNumberId,
        accessToken,
        to: phone,
        latitude: input.latitude,
        longitude: input.longitude,
        name: input.name,
        address: input.address,
      })
      return r.messageId
    }
    const r = await sendTextMessage({
      phoneNumberId: client.phoneNumberId,
      accessToken,
      to: phone,
      text: input.text,
    })
    return r.messageId
  }

  // Same phone-variant retry as /api/whatsapp/send — Meta sandbox and
  // numbers registered with/without a trunk 0 both require this to
  // reliably land a message.
  const variants = phoneVariants(sanitized)
  let workingPhone = sanitized
  let waMessageId = ''
  let lastError: unknown = null
  for (const v of variants) {
    try {
      waMessageId = await attempt(v)
      workingPhone = v
      lastError = null
      break
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!isRecipientNotAllowedError(msg)) throw err
      lastError = err
    }
  }
  if (lastError) throw lastError

  if (workingPhone !== sanitized) {
    await db.from('contacts').update({ phone: workingPhone }).eq('id', contact.id)
  }

  // Persist the sent message so it appears in the inbox with a real
  // Meta message id. sender_type='bot' distinguishes automation sends
  // from manual agent sends.
  const content_type =
    input.kind === 'template'
      ? 'template'
      : input.kind === 'image'
        ? 'image'
        : input.kind === 'video'
          ? 'video'
          : input.kind === 'document'
            ? 'document'
            : input.kind === 'interactive_list' || input.kind === 'interactive_buttons'
              ? 'interactive'
              : input.kind === 'location'
                ? 'location'
                : 'text'
  const content_text =
    input.kind === 'text'
      ? input.text
      : input.kind === 'image' || input.kind === 'video' || input.kind === 'document'
        ? input.caption ?? null
        : input.kind === 'interactive_list' || input.kind === 'interactive_buttons'
          ? input.bodyText
          : input.kind === 'location'
            ? [input.name, input.address].filter(Boolean).join(' - ') || null
            : null
  const template_name = input.kind === 'template' ? input.templateName : null
  const media_url =
    input.kind === 'image'
      ? input.imageUrl
      : input.kind === 'video' && 'link' in input.video
        ? input.video.link
        : input.kind === 'document' && 'link' in input.document
          ? input.document.link
          : input.kind === 'interactive_buttons'
            ? input.headerImageUrl ?? null
            : null
  // What we offered, for the inbox to render as read-only chips
  // (migration 043) — distinct from interactive_reply_id, which is
  // only ever set by the webhook on the customer's tap.
  const interactive_options =
    input.kind === 'interactive_buttons'
      ? input.buttons.map((b) => b.title)
      : input.kind === 'interactive_list'
        ? input.sections.flatMap((s) => s.rows.map((r) => r.title))
        : null

  const { error: msgErr } = await db.from('messages').insert({
    conversation_id: input.conversationId,
    sender_type: 'bot',
    content_type,
    content_text,
    interactive_options,
    media_url,
    template_name,
    message_id: waMessageId,
    status: 'sent',
    // Distinguishes an engine send from a manual agent/API one
    // (messages.source, migration 058) — previously left at the
    // column default ('api'), which meant nothing could tell an
    // automation/flow send apart from a human-typed one.
    source: 'automation',
  })
  if (msgErr) {
    // Meta already has the message; record the DB error but don't pretend
    // the send failed. The engine wraps this in a log line.
    throw new Error(`sent to Meta but DB insert failed: ${msgErr.message}`)
  }

  await db
    .from('conversations')
    .update({
      last_message_text:
        input.kind === 'template'
          ? `[template:${input.templateName}]`
          : input.kind === 'image'
            ? input.caption || '[image]'
            : input.kind === 'video'
              ? input.caption || '[video]'
              : input.kind === 'document'
                ? input.caption || '[document]'
                : input.kind === 'interactive_list' || input.kind === 'interactive_buttons'
                  ? input.bodyText
                  : input.kind === 'location'
                    ? input.name || '[location]'
                    : input.text,
      last_message_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.conversationId)

  return { whatsapp_message_id: waMessageId }
}
