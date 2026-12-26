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
    .select('id, name, type, city, logo_url, plan, status, trial_ends_at, owner_phone, created_at')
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
  const members = (roster ?? []).map((r) => ({
    user_id: r.user_id,
    role: r.role,
    created_at: r.created_at,
    full_name: profileByUserId.get(r.user_id as string)?.full_name ?? null,
    email: profileByUserId.get(r.user_id as string)?.email ?? null,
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

const patchSchema = z
  .object({
    owner_phone: z.string().refine(isValidE164, 'Must be a valid E.164 phone number (e.g. +919876543210)').optional(),
    plan: z.enum(PLANS).optional(),
  })
  .refine((data) => data.owner_phone !== undefined || data.plan !== undefined, {
    message: 'Provide at least one field to update',
  })

/**
 * PATCH /api/admin/businesses/[id] — self-serve fields a platform
 * admin can edit directly: the owner's personal phone the
 * results_summary_v1 WhatsApp summary is sent to (T9, migration 032),
 * and the business's plan (M1-5's starter/growth/pro — controls the
 * staff-seat limit and feature gates in src/lib/plans/features.ts).
 * Plan is otherwise only ever set once, at creation
 * (POST /api/admin/businesses) — this is the only way to change it
 * afterwards. Nothing else about a business is editable through this
 * route yet.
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
  if (parsed.data.plan !== undefined) {
    const { data: current } = await db.from('businesses').select('plan').eq('id', businessId).maybeSingle()
    previousPlan = (current?.plan as string | undefined) ?? null
  }

  const updates: { owner_phone?: string; plan?: (typeof PLANS)[number] } = {}
  if (parsed.data.owner_phone !== undefined) updates.owner_phone = parsed.data.owner_phone
  if (parsed.data.plan !== undefined) updates.plan = parsed.data.plan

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

  return NextResponse.json({ success: true })
}
