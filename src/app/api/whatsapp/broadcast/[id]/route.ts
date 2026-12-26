import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getBusinessIdForUser } from '@/lib/whatsapp/account-resolver'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { writeAuditLog } from '@/lib/audit/log'

type Action = 'pause' | 'resume' | 'cancel'

/** Broadcast statuses each action is allowed to fire from. */
const ALLOWED_FROM: Record<Action, string[]> = {
  pause: ['scheduled', 'queued', 'sending'],
  resume: ['paused'],
  cancel: ['draft', 'scheduled', 'queued', 'sending', 'paused'],
}

const TARGET_STATUS: Record<Action, string> = {
  pause: 'paused',
  // Back to 'queued' (not 'sending') — claim_broadcast_recipients
  // accepts either, and the worker re-promotes it to 'sending' on its
  // next claim either way (migration 018).
  resume: 'queued',
  cancel: 'cancelled',
}

/**
 * Pause / resume / cancel a broadcast (T6). Scoped to the caller's
 * own business via RLS (`broadcasts` policy: `is_business_member(business_id)`,
 * migration 034) — this route still double-checks ownership explicitly
 * with `.eq('business_id', businessId)` rather than relying on RLS
 * alone, per CLAUDE.md's "Server-side code... must check ownership
 * explicitly." Scoped by business_id, not user_id: any business_users
 * member can pause/resume/cancel a broadcast another member created.
 *
 * Pausing stops the worker from claiming that broadcast's rows
 * (claim_broadcast_recipients only matches 'queued'/'sending'/
 * 'scheduled' broadcasts) without touching any individual recipient
 * row — resume just flips the broadcast status back and the next
 * worker cycle picks up exactly where it left off.
 *
 * Cancelling additionally bulk-marks every recipient still
 * queued/sending as 'cancelled' so they don't linger in a
 * will-never-be-claimed-again limbo and the detail page's counts read
 * as finished rather than stuck.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const supabase = await createClient()

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const businessId = await getBusinessIdForUser(supabase, user.id).catch(() => null)
    if (!businessId) {
      return NextResponse.json({ error: 'No business found for this account' }, { status: 400 })
    }

    const body = await request.json().catch(() => null)
    const action = body?.action as unknown
    if (action !== 'pause' && action !== 'resume' && action !== 'cancel') {
      return NextResponse.json(
        { error: 'action must be one of "pause", "resume", "cancel"' },
        { status: 400 },
      )
    }

    const { data: broadcast, error: fetchError } = await supabase
      .from('broadcasts')
      .select('id, status')
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (fetchError || !broadcast) {
      return NextResponse.json({ error: 'Broadcast not found' }, { status: 404 })
    }

    const allowedFrom = ALLOWED_FROM[action]
    if (!allowedFrom.includes(broadcast.status as string)) {
      return NextResponse.json(
        {
          error: `Cannot ${action} a broadcast with status "${broadcast.status}" (allowed from: ${allowedFrom.join(', ')})`,
        },
        { status: 409 },
      )
    }

    const { error: updateError } = await supabase
      .from('broadcasts')
      .update({ status: TARGET_STATUS[action] })
      .eq('id', id)
      .eq('business_id', businessId)
      .in('status', allowedFrom)

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 })
    }

    if (action === 'cancel') {
      await supabase
        .from('broadcast_recipients')
        .update({ status: 'cancelled', error_message: 'Broadcast cancelled by user' })
        .eq('broadcast_id', id)
        .in('status', ['queued', 'sending'])

      await writeAuditLog(supabaseAdmin(), {
        actorUserId: user.id,
        actorEmail: user.email ?? null,
        actorRole: 'owner',
        action: 'broadcast_cancelled',
        businessId,
        targetType: 'broadcasts',
        targetId: id,
      })
    }

    return NextResponse.json({ id, status: TARGET_STATUS[action] })
  } catch (error) {
    console.error('Error in broadcast PATCH:', error)
    return NextResponse.json({ error: 'Failed to update broadcast' }, { status: 500 })
  }
}
