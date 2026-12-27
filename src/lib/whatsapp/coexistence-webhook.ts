import type { SupabaseClient } from '@supabase/supabase-js'
import { getMediaUrl } from './meta-api'
import { normalizePhone, phonesMatch } from './phone-utils'
import { CONTENT_TYPE_ALLOWLIST } from './content-types'
import { reportError } from '@/lib/errors/report'

/**
 * Coexistence webhook fields (STATUS.md open item 3, Part E of
 * docs/Phase0/COEXISTENCE_EMBEDDED_SIGNUP.md) — kept out of
 * src/app/api/whatsapp/webhook/route.ts, already long, per CLAUDE.md's
 * "keep files under ~400 lines". Payload shapes below are verified
 * against Meta's own webhook reference pages (fetched directly, not
 * assumed from the generic `messages` shape — they differ):
 *   - smb_message_echoes: `value.message_echoes[]`, not `value.messages`.
 *   - history: `value.history[]` -> `{metadata, threads[]}` ->
 *     `threads[].messages[]`, not a flat message array.
 *   - smb_app_state_sync: `value.state_sync[]`, one row per contact
 *     add/remove — there is no separate "sync complete" event.
 *   - account_update: NEVER carries a phone number or phone_number_id
 *     (confirmed on every documented example) — routes by
 *     `value.waba_info.waba_id` when present, else `entry.id`.
 *
 * Deliberately does NOT import resolveBusinessForPhoneNumber/
 * findOrCreateContact/findOrCreateConversation from route.ts — that
 * would be a circular import (route.ts imports this module's
 * handlers). route.ts already resolves `routed` once per change
 * before dispatching on `change.field`; every handler below takes it
 * as a parameter instead of re-resolving it. Contact/conversation
 * lookup is reimplemented locally (small, no business logic beyond
 * find-or-create) rather than exported from route.ts purely to avoid
 * that cycle.
 */

export interface RoutedAccount {
  businessId: string
  userId: string
  accessToken: string
}

async function findOrCreateContactLocal(
  db: SupabaseClient,
  userId: string,
  businessId: string,
  phone: string,
  name: string,
): Promise<{ id: string } | null> {
  const { data: contacts, error: contactsError } = await db.from('contacts').select('id, phone, name').eq('user_id', userId)
  if (contactsError) {
    console.error('[coexistence-webhook] contacts lookup failed:', contactsError.message)
    return null
  }
  const existing = contacts?.find((c: { phone: string }) => phonesMatch(c.phone, phone))
  if (existing) return { id: existing.id }

  const { data: created, error: createError } = await db
    .from('contacts')
    .insert({ user_id: userId, business_id: businessId, phone, name: name || phone })
    .select('id')
    .single()
  if (createError) {
    console.error('[coexistence-webhook] contact create failed:', createError.message)
    return null
  }
  return created
}

async function findOrCreateConversationLocal(
  db: SupabaseClient,
  userId: string,
  businessId: string,
  contactId: string,
): Promise<{ id: string } | null> {
  const { data: existing } = await db
    .from('conversations')
    .select('id')
    .eq('user_id', userId)
    .eq('contact_id', contactId)
    .maybeSingle()
  if (existing) return existing

  const { data: created, error: createError } = await db
    .from('conversations')
    .insert({ user_id: userId, business_id: businessId, contact_id: contactId })
    .select('id')
    .single()
  if (createError) {
    console.error('[coexistence-webhook] conversation create failed:', createError.message)
    return null
  }
  return created
}

// ============================================================
// account_update — PARTNER_REMOVED / ACCOUNT_OFFBOARDED / ACCOUNT_RECONNECTED
// ============================================================

export interface AccountUpdateValue {
  event?: string
  waba_info?: { waba_id?: string; owner_business_id?: string }
  disconnection_info?: { reason?: string; initiated_by?: string }
}

/**
 * Writes `link_status` only — never `status` (Meta's raw phone-health
 * string, untouched). Applies to every whatsapp_accounts row under
 * the resolved waba_id: these three events never identify a single
 * phone number, so a WABA with more than one connected number is
 * disconnected/reconnected as a unit.
 */
export async function handleAccountUpdate(
  db: SupabaseClient,
  entryId: string,
  value: AccountUpdateValue,
): Promise<void> {
  const event = value.event
  const wabaId = value.waba_info?.waba_id ?? entryId
  if (!wabaId) return

  if (event === 'PARTNER_REMOVED' || event === 'ACCOUNT_OFFBOARDED') {
    const reason = value.disconnection_info?.reason ?? (event === 'ACCOUNT_OFFBOARDED' ? 'ACCOUNT_OFFBOARDED' : null)
    const { error } = await db
      .from('whatsapp_accounts')
      .update({
        link_status: 'disconnected',
        disconnected_reason: reason,
        disconnected_at: new Date().toISOString(),
      })
      .eq('waba_id', wabaId)
    if (error) console.error('[coexistence-webhook] account_update disconnect update failed:', error.message)
    return
  }

  if (event === 'ACCOUNT_RECONNECTED') {
    const { error } = await db
      .from('whatsapp_accounts')
      .update({ link_status: 'linked', disconnected_reason: null, disconnected_at: null })
      .eq('waba_id', wabaId)
    if (error) console.error('[coexistence-webhook] account_update reconnect update failed:', error.message)
    return
  }

  // Every other account_update event (ACCOUNT_VIOLATION, billing/
  // pricing updates, calling events, etc.) is outside this feature's
  // scope — intentionally ignored, not an error.
}

// ============================================================
// smb_message_echoes — a message sent from the WhatsApp Business app
// or a linked companion device, always business -> customer.
// ============================================================

interface MessageEchoItem {
  from?: string
  to?: string
  to_user_id?: string
  id: string
  timestamp: string
  type: string
  text?: { body?: string }
  image?: { id?: string; caption?: string }
  video?: { id?: string; caption?: string }
  document?: { id?: string; caption?: string; filename?: string }
  revoke?: { original_message_id?: string }
  edit?: { original_message_id?: string }
}

export interface MessageEchoesValue {
  metadata?: { phone_number_id?: string }
  message_echoes?: MessageEchoItem[]
  contacts?: Array<{ wa_id: string; profile?: { username?: string } }>
}

async function resolveEchoMedia(
  item: MessageEchoItem,
  accessToken: string,
): Promise<{ contentText: string | null; mediaUrl: string | null }> {
  const mediaRef = item.image ?? item.video ?? item.document
  if (!mediaRef?.id) {
    return { contentText: item.text?.body ?? null, mediaUrl: null }
  }
  try {
    await getMediaUrl({ mediaId: mediaRef.id, accessToken })
    return {
      contentText: 'caption' in mediaRef ? (mediaRef.caption ?? null) : null,
      mediaUrl: `/api/whatsapp/media/${mediaRef.id}`,
    }
  } catch (err) {
    console.error('[coexistence-webhook] echo media verify failed:', err instanceof Error ? err.message : err)
    return { contentText: 'caption' in mediaRef ? (mediaRef.caption ?? null) : null, mediaUrl: null }
  }
}

export async function handleSmbMessageEchoes(
  db: SupabaseClient,
  routed: RoutedAccount,
  value: MessageEchoesValue,
): Promise<void> {
  const items = value.message_echoes ?? []
  if (items.length === 0) return

  for (const item of items) {
    // revoke/edit mutate a previously-synced message rather than add a
    // new one — applying that is out of scope for this pass. Logged,
    // not silently dropped.
    if (item.type === 'revoke' || item.type === 'edit') {
      console.warn(`[coexistence-webhook] echo ${item.type} not applied (original ${item.id})`)
      continue
    }

    const customerPhone = item.to ? normalizePhone(item.to) : null
    if (!customerPhone) {
      console.warn('[coexistence-webhook] echo with no resolvable customer phone, skipped:', item.id)
      continue
    }

    const contact = await findOrCreateContactLocal(db, routed.userId, routed.businessId, customerPhone, customerPhone)
    if (!contact) continue
    const conversation = await findOrCreateConversationLocal(db, routed.userId, routed.businessId, contact.id)
    if (!conversation) continue

    const { contentText, mediaUrl } = await resolveEchoMedia(item, routed.accessToken)
    const contentType = CONTENT_TYPE_ALLOWLIST.has(item.type) ? item.type : 'text'

    const { error } = await db.rpc('insert_synced_message', {
      p_conversation_id: conversation.id,
      p_business_id: routed.businessId,
      p_sender_type: 'agent',
      p_content_type: contentType,
      p_content_text: contentText,
      p_media_url: mediaUrl,
      p_message_id: item.id,
      p_status: 'sent',
      p_created_at: new Date(parseInt(item.timestamp, 10) * 1000).toISOString(),
      p_source: 'phone_app',
    })
    if (error) console.error('[coexistence-webhook] insert_synced_message (echo) failed:', error.message)
  }
}

// ============================================================
// history — chat history sync, mixed direction, chunked (phase/progress)
// ============================================================

interface HistoryMessageItem {
  from?: string
  from_user_id?: string
  id: string
  timestamp: string
  type: string
  text?: { body?: string }
  image?: { id?: string; caption?: string }
  video?: { id?: string; caption?: string }
  document?: { id?: string; caption?: string }
  history_context?: { status?: string }
}

interface HistoryThread {
  id?: string
  context?: { wa_id?: string }
  messages?: HistoryMessageItem[]
}

interface HistoryItem {
  metadata?: { phase?: number; chunk_order?: number; progress?: number }
  threads?: HistoryThread[]
  errors?: Array<{ code?: number; message?: string }>
}

export interface HistoryValue {
  metadata?: { phone_number_id?: string }
  history?: HistoryItem[]
}

const HISTORY_STATUS_MAP: Record<string, string> = {
  SENT: 'sent',
  DELIVERED: 'delivered',
  READ: 'read',
  PLAYED: 'read',
  PENDING: 'sending',
  ERROR: 'failed',
}

export async function handleHistorySync(
  db: SupabaseClient,
  phoneNumberId: string,
  routed: RoutedAccount,
  value: HistoryValue,
): Promise<void> {
  const items = value.history ?? []
  if (items.length === 0) return

  let sawError = false
  let sawFullProgress = false

  for (const item of items) {
    if (item.errors?.length) {
      sawError = true
      await reportError({
        source: 'webhook',
        code: 'history_sync_declined',
        message: `History sync declined for phone_number_id ${phoneNumberId}: ${item.errors[0]?.message ?? item.errors[0]?.code}`,
        businessId: routed.businessId,
      }).catch(() => {})
      continue
    }
    if (item.metadata?.phase === 2 && item.metadata?.progress === 100) sawFullProgress = true

    for (const thread of item.threads ?? []) {
      const customerPhone = thread.id ? normalizePhone(thread.id) : thread.context?.wa_id ? normalizePhone(thread.context.wa_id) : null
      if (!customerPhone) continue

      const contact = await findOrCreateContactLocal(db, routed.userId, routed.businessId, customerPhone, customerPhone)
      if (!contact) continue
      const conversation = await findOrCreateConversationLocal(db, routed.userId, routed.businessId, contact.id)
      if (!conversation) continue

      for (const message of thread.messages ?? []) {
        const senderType = message.from_user_id ? 'customer' : 'agent'
        const mediaRef = message.image ?? message.video ?? message.document
        const contentType =
          message.type === 'media_placeholder'
            ? 'text'
            : CONTENT_TYPE_ALLOWLIST.has(message.type)
              ? message.type
              : 'text'
        const contentText =
          message.type === 'media_placeholder'
            ? '[Media — pending]'
            : (message.text?.body ?? (mediaRef && 'caption' in mediaRef ? mediaRef.caption ?? null : null))
        const status = HISTORY_STATUS_MAP[message.history_context?.status ?? ''] ?? 'delivered'

        const { error } = await db.rpc('insert_synced_message', {
          p_conversation_id: conversation.id,
          p_business_id: routed.businessId,
          p_sender_type: senderType,
          p_content_type: contentType,
          p_content_text: contentText,
          p_media_url: null,
          p_message_id: message.id,
          p_status: status,
          p_created_at: new Date(parseInt(message.timestamp, 10) * 1000).toISOString(),
          p_source: 'history',
        })
        if (error) console.error('[coexistence-webhook] insert_synced_message (history) failed:', error.message)
      }
    }
  }

  const nextStatus = sawError ? 'error' : sawFullProgress ? 'done' : 'in_progress'
  const { error } = await db
    .from('whatsapp_accounts')
    .update({ history_sync_status: nextStatus })
    .eq('phone_number_id', phoneNumberId)
  if (error) console.warn('[coexistence-webhook] history_sync_status update failed:', error.message)
}

// ============================================================
// smb_app_state_sync — per-contact add/remove from the phone app's
// own contact list. No separate "sync complete" event exists (Meta's
// own doc has no such field) — contacts_sync_status is set to 'done'
// after every batch this handler processes, since this field also
// fires for ongoing contact changes post-initial-sync, not only the
// first request.
// ============================================================

interface StateSyncContact {
  full_name?: string
  first_name?: string
  phone_number?: string
  user_id?: string
}

interface StateSyncItem {
  type?: string
  contact?: StateSyncContact
  action?: 'add' | 'remove'
}

export interface SmbAppStateSyncValue {
  metadata?: { phone_number_id?: string }
  state_sync?: StateSyncItem[]
}

export async function handleSmbAppStateSync(
  db: SupabaseClient,
  phoneNumberId: string,
  routed: RoutedAccount,
  value: SmbAppStateSyncValue,
): Promise<void> {
  const items = value.state_sync ?? []
  if (items.length === 0) return

  for (const item of items) {
    if (item.type !== 'contact' || !item.contact?.phone_number) continue
    // 'remove' (contact deleted on the phone app) is deliberately a
    // no-op here — deleting the matching CRM contact/conversation
    // history based on an upstream signal would be destructive and
    // is not reversible from this webhook alone.
    if (item.action !== 'add') continue

    const phone = normalizePhone(item.contact.phone_number)
    const name = item.contact.full_name ?? item.contact.first_name ?? phone
    await findOrCreateContactLocal(db, routed.userId, routed.businessId, phone, name)
  }

  const { error } = await db
    .from('whatsapp_accounts')
    .update({ contacts_sync_status: 'done' })
    .eq('phone_number_id', phoneNumberId)
  if (error) console.warn('[coexistence-webhook] contacts_sync_status update failed:', error.message)
}
