import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'
import { buildOnboardingChecklist, loadOnboardingChecklistSignals } from '@/lib/business/checklist'
import { isValidE164 } from '@/lib/whatsapp/phone-utils'
import { PLANS } from '@/lib/plans/features'

/**
 * GET /api/admin/businesses/[id]
 *
 * The "business switcher" detail/impersonate view (M1-2 item 5): a
 * platform admin's read-only look at one business — roster, default
 * WhatsApp account, onboarding checklist, recent admin activity.
 * Every call is itself an audited action (`admin_viewed_business`),
 * since this is the impersonation surface.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: businessId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !isPlatformAdminEmail(user.email)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()

  const { data: business, error: bizErr } = await db
    .from('businesses')
    .select(
      'id, name, type, city, logo_url, plan, status, trial_ends_at, owner_phone, suspended_reason, suspended_at, archived_at, notes, created_at, connection_type',
    )
    .eq('id', businessId)
    .maybeSingle()
  if (bizErr || !business) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const { data: roster } = await db
    .from('business_users')
    .select('user_id, role, created_at')
    .eq('business_id', businessId)
  const userIds = (roster ?? []).map((r) => r.user_id as string)
  const { data: profiles } = userIds.length
    ? await db.from('profiles').select('user_id, full_name, email').in('user_id', userIds)
    : { data: [] }
  const profileByUserId = new Map((profiles ?? []).map((p) => [p.user_id as string, p]))

  // P0 admin/client management Part C: same invited-vs-active overlay
  // the owner's Team panel uses (src/app/api/business/staff/route.ts) —
  // read-only here, no admin-side remove/role-change yet.
  const { data: invites } = userIds.length
    ? await db
        .from('business_invites')
        .select('invited_user_id, status, created_at')
        .eq('business_id', businessId)
        .in('invited_user_id', userIds)
        .order('created_at', { ascending: false })
    : { data: [] }
  const inviteStatusByUserId = new Map<string, string>()
  for (const inv of invites ?? []) {
    const uid = inv.invited_user_id as string
    if (!inviteStatusByUserId.has(uid)) inviteStatusByUserId.set(uid, inv.status as string)
  }

  const members = (roster ?? []).map((r) => ({
    user_id: r.user_id,
    role: r.role,
    created_at: r.created_at,
    full_name: profileByUserId.get(r.user_id as string)?.full_name ?? null,
    email: profileByUserId.get(r.user_id as string)?.email ?? null,
    invite_status: inviteStatusByUserId.get(r.user_id as string) ?? null,
  }))

  const { data: account } = await db
    .from('whatsapp_accounts')
    .select('phone_number_id, display_name, status, token_source, is_default')
    .eq('business_id', businessId)
    .eq('is_default', true)
    .maybeSingle()

  const checklist = buildOnboardingChecklist(await loadOnboardingChecklistSignals(db, businessId))

  const { data: auditLog } = await db
    .from('audit_log')
    .select('id, admin_email, action, metadata, created_at')
    .eq('target_business_id', businessId)
    .order('created_at', { ascending: false })
    .limit(20)

  await db.from('audit_log').insert({
    admin_user_id: user.id,
    admin_email: user.email,
    action: 'admin_viewed_business',
    target_business_id: businessId,
    metadata: {},
  })

  return NextResponse.json({
    business,
    members,
    whatsapp_account: account ?? null,
    checklist,
    audit_log: auditLog ?? [],
  })
}

const LIFECYCLE_STATUSES = ['active', 'suspended', 'archived'] as const

const patchSchema = z
  .object({
    owner_phone: z.string().refine(isValidE164, 'Must be a valid E.164 phone number (e.g. +919876543210)').optional(),
    plan: z.enum(PLANS).optional(),
    status: z.enum(LIFECYCLE_STATUSES).optional(),
    reason: z.string().trim().min(1).max(500).optional(),
    notes: z.string().trim().max(5000).optional(),
  })
  .refine(
    (data) =>
      data.owner_phone !== undefined ||
      data.plan !== undefined ||
      data.status !== undefined ||
      data.notes !== undefined,
    { message: 'Provide at least one field to update' },
  )
  .refine((data) => data.status !== 'suspended' || !!data.reason, {
    message: 'A reason is required to suspend a business',
  })
  .refine((data) => data.status !== 'archived' || !!data.reason, {
    message: 'A reason is required to archive a business',
  })

/**
 * PATCH /api/admin/businesses/[id] — self-serve fields a platform
 * admin can edit directly: the owner's personal phone the
 * results_summary_v1 WhatsApp summary is sent to (T9, migration 032),
 * the business's plan (M1-5 — controls the staff-seat limit and
 * feature gates in src/lib/plans/features.ts), admin-only notes, and
 * (P0 admin/client management Part B) the lifecycle status —
 * suspend/reactivate/archive. Every field change is its own audit_log
 * row; a status change additionally requires `reason` for
 * suspend/archive (reactivate needs none) and clears the
 * suspended_reason/suspended_at/archived_at columns when reactivating,
 * since the whole point of those columns is "why is this business
 * blocked right now" — nothing to say once it isn't.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: businessId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !isPlatformAdminEmail(user.email)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }

  const db = supabaseAdmin()

  let previousPlan: string | null = null
  let previousStatus: string | null = null
  if (parsed.data.plan !== undefined || parsed.data.status !== undefined) {
    const { data: current } = await db.from('businesses').select('plan, status').eq('id', businessId).maybeSingle()
    previousPlan = (current?.plan as string | undefined) ?? null
    previousStatus = (current?.status as string | undefined) ?? null
  }

  const updates: {
    owner_phone?: string
    plan?: (typeof PLANS)[number]
    status?: (typeof LIFECYCLE_STATUSES)[number]
    notes?: string
    suspended_reason?: string | null
    suspended_at?: string | null
    archived_at?: string | null
  } = {}
  if (parsed.data.owner_phone !== undefined) updates.owner_phone = parsed.data.owner_phone
  if (parsed.data.plan !== undefined) updates.plan = parsed.data.plan
  if (parsed.data.notes !== undefined) updates.notes = parsed.data.notes
  if (parsed.data.status !== undefined) {
    updates.status = parsed.data.status
    if (parsed.data.status === 'suspended') {
      updates.suspended_reason = parsed.data.reason ?? null
      updates.suspended_at = new Date().toISOString()
    } else if (parsed.data.status === 'archived') {
      updates.suspended_reason = parsed.data.reason ?? null
      updates.archived_at = new Date().toISOString()
    } else {
      updates.suspended_reason = null
      updates.suspended_at = null
      updates.archived_at = null
    }
  }

  const { error } = await db.from('businesses').update(updates).eq('id', businessId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  if (parsed.data.owner_phone !== undefined) {
    await db.from('audit_log').insert({
      admin_user_id: user.id,
      admin_email: user.email,
      action: 'admin_updated_owner_phone',
      target_business_id: businessId,
      metadata: {},
    })
  }
  if (parsed.data.plan !== undefined) {
    await db.from('audit_log').insert({
      admin_user_id: user.id,
      admin_email: user.email,
      action: 'admin_updated_plan',
      target_business_id: businessId,
      metadata: { from: previousPlan, to: parsed.data.plan },
    })
  }
  if (parsed.data.notes !== undefined) {
    await db.from('audit_log').insert({
      admin_user_id: user.id,
      admin_email: user.email,
      action: 'admin_updated_notes',
      target_business_id: businessId,
      metadata: {},
    })
  }
  if (parsed.data.status !== undefined) {
    const action =
      parsed.data.status === 'suspended'
        ? 'business_suspended'
        : parsed.data.status === 'archived'
          ? 'business_archived'
          : 'business_reactivated'
    await db.from('audit_log').insert({
      admin_user_id: user.id,
      admin_email: user.email,
      action,
      target_business_id: businessId,
      metadata: { from: previousStatus, to: parsed.data.status, reason: parsed.data.reason ?? null },
    })
  }

  return NextResponse.json({ success: true })
}

const deleteSchema = z.object({
  confirmName: z.string().trim().min(1, 'Type the business name to confirm'),
})

/**
 * DELETE /api/admin/businesses/[id] — permanently removes a business
 * and everything scoped to it (contacts, messages, broadcasts,
 * templates, etc. — every business_id foreign key cascades). Requires
 * typing the business's exact current name as confirmName in the
 * body, since this can't be undone; Suspend/Archive (PATCH above)
 * cover the reversible "stop this account" case, this is for cleaning
 * up an onboarding mistake or a test business.
 *
 * Any member with no OTHER business (business_users row) has their
 * auth account deleted too (profiles cascades off auth.users) —
 * leaving them a login with nothing to sign into isn't useful. A
 * member who's also on another business just loses access to this
 * one; their account stays.
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: businessId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !isPlatformAdminEmail(user.email)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const parsed = deleteSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }

  const db = supabaseAdmin()

  const { data: business } = await db.from('businesses').select('id, name').eq('id', businessId).maybeSingle()
  if (!business) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  if (parsed.data.confirmName !== business.name) {
    return NextResponse.json({ error: 'Business name did not match — nothing was deleted' }, { status: 400 })
  }

  const { data: roster } = await db.from('business_users').select('user_id').eq('business_id', businessId)
  const memberUserIds = [...new Set((roster ?? []).map((r) => r.user_id as string))]

  const orphanedUserIds: string[] = []
  for (const uid of memberUserIds) {
    const { count } = await db
      .from('business_users')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', uid)
      .neq('business_id', businessId)
    if (!count) orphanedUserIds.push(uid)
  }

  // Logged before the delete, not after — target_business_id is
  // ON DELETE SET NULL for existing rows, but a fresh insert still
  // needs a real, currently-existing business to reference.
  await db.from('audit_log').insert({
    admin_user_id: user.id,
    admin_email: user.email,
    action: 'business_deleted',
    target_business_id: businessId,
    metadata: { name: business.name, member_count: memberUserIds.length, deleted_owner_user_ids: orphanedUserIds },
  })

  const { error: deleteErr } = await db.from('businesses').delete().eq('id', businessId)
  if (deleteErr) {
    return NextResponse.json({ error: deleteErr.message }, { status: 500 })
  }

  for (const uid of orphanedUserIds) {
    await db.auth.admin.deleteUser(uid)
  }

  return NextResponse.json({ success: true, deletedOwnerUserIds: orphanedUserIds })
}
