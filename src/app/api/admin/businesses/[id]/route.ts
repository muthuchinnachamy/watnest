import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'
import { buildOnboardingChecklist, loadOnboardingChecklistSignals } from '@/lib/business/checklist'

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
    .select('id, name, type, city, logo_url, plan, status, trial_ends_at, created_at')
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

  const ownerUserId = members.find((m) => m.role === 'owner')?.user_id as string | undefined

  const { data: account } = await db
    .from('whatsapp_accounts')
    .select('phone_number_id, display_name, status, token_source, is_default')
    .eq('business_id', businessId)
    .eq('is_default', true)
    .maybeSingle()

  const checklist = ownerUserId
    ? buildOnboardingChecklist(await loadOnboardingChecklistSignals(db, businessId, ownerUserId))
    : buildOnboardingChecklist({ numberConnected: false, approvedTemplateCount: 0, optInCount: 0, broadcastCount: 0 })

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
