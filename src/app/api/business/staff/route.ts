import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { inviteBusinessMember } from '@/lib/business/invite'
import { canInviteStaff, maxStaff, type BusinessPlanContext } from '@/lib/plans/features'

const inviteStaffSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  fullName: z.string().trim().min(1).max(200),
})

/** The caller's own business, only if they're its owner — staff can't invite staff. */
async function requireOwnBusiness(): Promise<{ userId: string; businessId: string } | null> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null

  const { data: membership } = await supabase
    .from('business_users')
    .select('business_id, role')
    .eq('user_id', user.id)
    .eq('role', 'owner')
    .maybeSingle()
  if (!membership) return null

  return { userId: user.id, businessId: membership.business_id as string }
}

async function loadPlanContext(
  db: ReturnType<typeof supabaseAdmin>,
  businessId: string,
): Promise<BusinessPlanContext> {
  const { data: biz } = await db
    .from('businesses')
    .select('plan, status, trial_ends_at')
    .eq('id', businessId)
    .single()
  return biz as BusinessPlanContext
}

/**
 * GET /api/business/staff — the owner's team roster (M1-2 item 4:
 * "Owner can invite staff"), plus the plan's staff-seat limit (M1-5
 * item 1) so the UI can lock the invite form with an "Upgrade" badge
 * once the seat cap is hit.
 */
export async function GET() {
  const caller = await requireOwnBusiness()
  if (!caller) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()
  const { data: roster } = await db
    .from('business_users')
    .select('user_id, role, created_at')
    .eq('business_id', caller.businessId)
  const userIds = (roster ?? []).map((r) => r.user_id as string)
  const { data: profiles } = userIds.length
    ? await db.from('profiles').select('user_id, full_name, email').in('user_id', userIds)
    : { data: [] }
  const profileByUserId = new Map((profiles ?? []).map((p) => [p.user_id as string, p]))

  const planContext = await loadPlanContext(db, caller.businessId)
  const staffCount = (roster ?? []).filter((r) => r.role === 'staff').length

  return NextResponse.json({
    members: (roster ?? []).map((r) => ({
      user_id: r.user_id,
      role: r.role,
      created_at: r.created_at,
      full_name: profileByUserId.get(r.user_id as string)?.full_name ?? null,
      email: profileByUserId.get(r.user_id as string)?.email ?? null,
    })),
    plan: planContext.plan,
    staff_limit: maxStaff(planContext),
    can_invite_more: canInviteStaff(planContext, staffCount),
  })
}

/**
 * POST /api/business/staff — owner invites a staff member. Staff get
 * role 'staff': inbox, contacts, redeem only — no settings, no
 * billing (enforced in the settings page, see canAccessSettings).
 */
export async function POST(request: NextRequest) {
  const caller = await requireOwnBusiness()
  if (!caller) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const parsed = inviteStaffSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }

  const db = supabaseAdmin()

  const planContext = await loadPlanContext(db, caller.businessId)
  if (planContext.status !== 'trial' && planContext.status !== 'active') {
    return NextResponse.json({ error: 'This business is suspended. Contact Home Button to reactivate it.' }, { status: 403 })
  }
  const { count: staffCount } = await db
    .from('business_users')
    .select('user_id', { count: 'exact', head: true })
    .eq('business_id', caller.businessId)
    .eq('role', 'staff')
  if (!canInviteStaff(planContext, staffCount ?? 0)) {
    return NextResponse.json(
      { error: `Your ${planContext.plan} plan allows ${maxStaff(planContext)} staff login(s). Upgrade to invite more.` },
      { status: 403 },
    )
  }

  const result = await inviteBusinessMember({
    db,
    businessId: caller.businessId,
    email: parsed.data.email,
    fullName: parsed.data.fullName,
    role: 'staff',
    invitedBy: caller.userId,
    redirectOrigin: request.nextUrl.origin,
  })
  if ('error' in result) {
    return NextResponse.json({ error: result.error }, { status: 500 })
  }

  return NextResponse.json(result, { status: 201 })
}
