import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { uploadMedia } from '@/lib/whatsapp/meta-api'
import { getWhatsAppClient, getBusinessIdForUser } from '@/lib/whatsapp/account-resolver'
import { requireAction } from '@/lib/business/access'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { isAllowedHeaderImageMime, MAX_HEADER_IMAGE_BYTES } from '@/lib/broadcasts/image-upload'
import { BUTTON_ACTIONS } from '@/lib/broadcasts/button-actions'
import { writeAuditLog } from '@/lib/audit/log'
import type { ButtonAction } from '@/types'

interface CreateBroadcastBody {
  name?: unknown
  template_name?: unknown
  template_language?: unknown
  template_variables?: unknown
  contactIds?: unknown
  scheduled_at?: unknown
  /** Supabase Storage public URL for an IMAGE-header template (T7) —
   *  uploaded once to Meta below, never trusted as the send-time asset
   *  itself (the worker always sends by the resulting Meta media id). */
  headerImageUrl?: unknown
  /** Quick-reply button config (T8) — see migration 020. */
  buttonAction?: unknown
  offerCodePrefix?: unknown
  actionValidUntil?: unknown
  actionReplyEn?: unknown
  actionReplyTa?: unknown
}

const DEFAULT_SEND_RATE = 10
const MAX_SEND_RATE = 20

/**
 * Create + queue a broadcast (T6). This used to also send every
 * message synchronously, in a plain for-loop, inside this one
 * request — no throttle, no retry, and it timed out on larger
 * recipient lists. Sending now happens entirely in
 * POST /api/whatsapp/broadcast/worker, drained on a schedule; this
 * route's only job is to create the `broadcasts` row and one
 * `broadcast_recipients` row per recipient with status 'queued' (or
 * 'scheduled' if `scheduled_at` is in the future), then return
 * immediately.
 *
 * Deliberately takes `contactIds`, never phone numbers or
 * pre-resolved per-contact template params — each row stores only the
 * contactId; the worker re-resolves the current phone/consent/
 * template variables from the DB right before it actually sends (see
 * src/lib/broadcasts/worker.ts), so a contact who opts out, or whose
 * custom-field values change, between queueing and a (possibly much
 * later, if scheduled) send is still caught correctly — this is the
 * T5 "assertion right before each send" guarantee, just relocated
 * from this route to the worker now that sending moved there too.
 *
 * `contactIds` are re-verified against this user's own `contacts`
 * here (existence + ownership) before any row is inserted — a
 * crafted id that isn't actually one of this user's contacts is
 * silently dropped rather than creating a dangling recipient row.
 */
export async function POST(request: Request) {
  try {
    const supabase = await createClient()

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // RBAC v2: this route actually sends (queues for immediate/scheduled
    // dispatch) — staff get 'broadcasts.create_draft' only, via the
    // separate client-side "Save draft" write straight to `broadcasts`
    // (no recipients queued there). 'broadcasts.send' is owner/manager.
    if (!(await requireAction(supabase, user, 'broadcasts.send'))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    // Per-user broadcast-creation budget — unchanged from before.
    const limit = checkRateLimit(`broadcast:${user.id}`, RATE_LIMITS.broadcast)
    if (!limit.success) {
      return rateLimitResponse(limit)
    }

    const body = (await request.json()) as CreateBroadcastBody
    const {
      name,
      template_name,
      template_language,
      template_variables,
      contactIds,
      scheduled_at,
      headerImageUrl,
      buttonAction,
      offerCodePrefix,
      actionValidUntil,
      actionReplyEn,
      actionReplyTa,
    } = body

    if (typeof name !== 'string' || !name.trim()) {
      return NextResponse.json({ error: 'name is required' }, { status: 400 })
    }
    if (typeof template_name !== 'string' || !template_name) {
      return NextResponse.json({ error: 'template_name is required' }, { status: 400 })
    }
    if (buttonAction != null && !BUTTON_ACTIONS.includes(buttonAction as ButtonAction)) {
      return NextResponse.json({ error: 'buttonAction is not a recognized action' }, { status: 400 })
    }
    if (!Array.isArray(contactIds) || contactIds.length === 0) {
      return NextResponse.json(
        { error: '`contactIds` must be a non-empty array of contact ids' },
        { status: 400 },
      )
    }
    const uniqueContactIds = [
      ...new Set(contactIds.filter((id): id is string => typeof id === 'string' && id.length > 0)),
    ]
    if (uniqueContactIds.length === 0) {
      return NextResponse.json({ error: 'No valid contact id in `contactIds`' }, { status: 400 })
    }

    // Phase 1 — never a direct whatsapp_config lookup here; resolve
    // through account-resolver.ts (the only place a token is read),
    // using the service-role client since the token columns are
    // REVOKEd from the authenticated role (migration 023).
    const admin = supabaseAdmin()
    let accessToken: string
    let phoneNumberId: string
    let businessId: string
    try {
      businessId = await getBusinessIdForUser(admin, user.id)
      const client = await getWhatsAppClient(admin, { businessId })
      accessToken = client.token
      phoneNumberId = client.phoneNumberId
    } catch {
      return NextResponse.json(
        {
          error:
            'WhatsApp not configured. Please set up your WhatsApp integration first.',
        },
        { status: 400 },
      )
    }

    // IMAGE-header template (T7) — upload the wizard-chosen image to
    // Meta ONCE here, reusing the resulting media id for every
    // recipient (see worker.ts). Re-validates type/size server-side
    // even though the browser already compressed — never trust a
    // client-supplied URL's actual content without checking it.
    let headerMediaId: string | null = null
    if (typeof headerImageUrl === 'string' && headerImageUrl) {
      const imageRes = await fetch(headerImageUrl)
      if (!imageRes.ok) {
        return NextResponse.json({ error: 'Could not fetch the uploaded header image' }, { status: 400 })
      }
      const mimeType = imageRes.headers.get('content-type') ?? ''
      if (!isAllowedHeaderImageMime(mimeType)) {
        return NextResponse.json(
          { error: 'Header image must be JPEG or PNG' },
          { status: 400 },
        )
      }
      const buffer = Buffer.from(await imageRes.arrayBuffer())
      if (buffer.byteLength > MAX_HEADER_IMAGE_BYTES) {
        return NextResponse.json({ error: 'Header image exceeds the 5 MB limit' }, { status: 400 })
      }
      try {
        const { mediaId } = await uploadMedia({
          phoneNumberId,
          accessToken,
          buffer,
          mimeType,
          filename: 'header-image',
        })
        headerMediaId = mediaId
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error'
        return NextResponse.json(
          { error: `Failed to upload header image to WhatsApp: ${message}` },
          { status: 502 },
        )
      }
    }

    // Ownership check — never trust that a contactId in the request
    // actually belongs to this business (see docstring above). Scoped
    // by business_id, not user_id: contacts is business_id-scoped
    // (migration 034) and any business_users member can send to any
    // contact in their own business, not just ones they created.
    const { data: ownedContacts, error: contactsError } = await supabase
      .from('contacts')
      .select('id')
      .eq('business_id', businessId)
      .in('id', uniqueContactIds)

    if (contactsError) {
      return NextResponse.json(
        { error: `Failed to verify recipients: ${contactsError.message}` },
        { status: 500 },
      )
    }
    const verifiedContactIds = (ownedContacts ?? []).map((c) => c.id as string)
    if (verifiedContactIds.length === 0) {
      return NextResponse.json(
        { error: 'None of the given contactIds belong to this account' },
        { status: 400 },
      )
    }

    const { data: settingsRow } = await supabase
      .from('consent_settings')
      .select('send_rate_per_second')
      .eq('business_id', businessId)
      .maybeSingle()
    const ratePerSecond = Math.min(
      MAX_SEND_RATE,
      Math.max(1, settingsRow?.send_rate_per_second ?? DEFAULT_SEND_RATE),
    )

    const now = new Date()
    let scheduledAtIso: string | null = null
    if (typeof scheduled_at === 'string' && scheduled_at) {
      const parsed = new Date(scheduled_at)
      if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > now.getTime()) {
        scheduledAtIso = parsed.toISOString()
      }
    }
    const runAtIso = scheduledAtIso ?? now.toISOString()
    const initialStatus = scheduledAtIso ? 'scheduled' : 'queued'

    let actionValidUntilIso: string | null = null
    if (typeof actionValidUntil === 'string' && actionValidUntil) {
      const parsed = new Date(actionValidUntil)
      if (!Number.isNaN(parsed.getTime())) actionValidUntilIso = parsed.toISOString()
    }

    const { data: broadcast, error: broadcastError } = await supabase
      .from('broadcasts')
      .insert({
        user_id: user.id,
        business_id: businessId,
        name: name.trim(),
        template_name,
        template_language: typeof template_language === 'string' ? template_language : 'en_US',
        template_variables: template_variables ?? {},
        scheduled_at: scheduledAtIso,
        header_image_url: typeof headerImageUrl === 'string' ? headerImageUrl : null,
        header_media_id: headerMediaId,
        button_action: buttonAction ?? null,
        offer_code_prefix: typeof offerCodePrefix === 'string' ? offerCodePrefix : null,
        action_valid_until: actionValidUntilIso,
        action_reply_en: typeof actionReplyEn === 'string' && actionReplyEn ? actionReplyEn : null,
        action_reply_ta: typeof actionReplyTa === 'string' && actionReplyTa ? actionReplyTa : null,
        status: initialStatus,
        rate_per_second: ratePerSecond,
        total_recipients: verifiedContactIds.length,
        sent_count: 0,
        delivered_count: 0,
        read_count: 0,
        replied_count: 0,
        failed_count: 0,
      })
      .select()
      .single()

    if (broadcastError || !broadcast) {
      return NextResponse.json(
        { error: `Failed to create broadcast: ${broadcastError?.message ?? 'unknown error'}` },
        { status: 500 },
      )
    }

    await writeAuditLog(admin, {
      actorUserId: user.id,
      actorEmail: user.email ?? null,
      actorRole: 'owner',
      action: 'broadcast_created',
      businessId,
      targetType: 'broadcasts',
      targetId: broadcast.id as string,
      metadata: { name: name.trim(), recipients: verifiedContactIds.length },
    })

    const INSERT_BATCH_SIZE = 500
    for (let i = 0; i < verifiedContactIds.length; i += INSERT_BATCH_SIZE) {
      const slice = verifiedContactIds.slice(i, i + INSERT_BATCH_SIZE)
      const { error: recipientError } = await supabase.from('broadcast_recipients').insert(
        slice.map((contactId) => ({
          broadcast_id: broadcast.id,
          contact_id: contactId,
          status: 'queued' as const,
          run_at: runAtIso,
        })),
      )
      if (recipientError) {
        await supabase
          .from('broadcasts')
          .update({ status: 'failed' })
          .eq('id', broadcast.id)
        return NextResponse.json(
          { error: `Failed to queue recipients: ${recipientError.message}` },
          { status: 500 },
        )
      }
    }

    return NextResponse.json(
      {
        broadcastId: broadcast.id as string,
        status: initialStatus,
        queued: verifiedContactIds.length,
      },
      { status: 202 },
    )
  } catch (error) {
    console.error('Error in WhatsApp broadcast POST:', error)
    return NextResponse.json({ error: 'Failed to create broadcast' }, { status: 500 })
  }
}
