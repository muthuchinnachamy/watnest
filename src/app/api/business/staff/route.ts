import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { inviteBusinessMember } from '@/lib/business/invite'
import { requireBusinessRole, loadPlanContext } from '@/lib/business/staff-access'
import { can } from '@/lib/auth/permissions'
import { canInviteStaff, maxStaff } from '@/lib/plans/features'
import { writeAuditLog } from '@/lib/audit/log'

const inviteStaffSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  fullName: z.string().trim().min(1).max(200),
  // Someone is invited as staff or manager, never directly as owner —
  // owner is reached by promotion (PATCH .../[userId]) only.
  role: z.enum(['manager', 'staff']).default('staff'),
})

/**
 * GET /api/business/staff — the owner's team roster (M1-2 item 4:
 * "Owner can invite staff"), plus the plan's staff-seat limit (M1-5
 * item 1) so the UI can lock the invite form with an "Upgrade" badge
 * once the seat cap is hit.
 */
export async function GET() {
  const caller = await requireBusinessRole()
  if (!caller || !can(caller.role, 'team.manage_staff')) {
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

  // P0 admin/client management Part C: "invited vs active" — the
  // latest business_invites row per member tells the roster UI
  // whether someone has actually completed accept-invite yet.
  // business_users already has them (invite.ts links it eagerly), so
  // this is an overlay on the same roster, not a separate list.
  const { data: invites } = userIds.length
    ? await db
        .from('business_invites')
        .select('invited_user_id, status, created_at')
        .eq('business_id', caller.businessId)
        .in('invited_user_id', userIds)
        .order('created_at', { ascending: false })
    : { data: [] }
  const inviteStatusByUserId = new Map<string, string>()
  for (const inv of invites ?? []) {
    const uid = inv.invited_user_id as string
    if (!inviteStatusByUserId.has(uid)) inviteStatusByUserId.set(uid, inv.status as string)
  }

  const planContext = await loadPlanContext(db, caller.businessId)
  // Seats beyond the owner — manager and staff both count against the
  // plan's seat limit (STAFF_LIMIT in src/lib/plans/features.ts).
  const staffCount = (roster ?? []).filter((r) => r.role !== 'owner').length

  return NextResponse.json({
    members: (roster ?? []).map((r) => ({
      user_id: r.user_id,
      role: r.role,
      created_at: r.created_at,
      full_name: profileByUserId.get(r.user_id as string)?.full_name ?? null,
      email: profileByUserId.get(r.user_id as string)?.email ?? null,
      invite_status: inviteStatusByUserId.get(r.user_id as string) ?? null,
    })),
    plan: planContext.plan,
    staff_limit: maxStaff(planContext),
    can_invite_more: canInviteStaff(planContext, staffCount),
  })
}

/**
 * POST /api/business/staff — owner or manager invites a team member
 * as 'staff' or 'manager' (RBAC v2: src/lib/auth/permissions.ts). A
 * manager may only invite 'staff' — never a peer manager, never an
 * owner (that's team.manage_all, owner-only).
 */
export async function POST(request: NextRequest) {
  const caller = await requireBusinessRole()
  if (!caller || !can(caller.role, 'team.manage_staff')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const parsed = inviteStaffSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }

  // A manager can add staff only, never another manager (team.manage_all
  // — promoting/inviting peers — stays owner-only).
  if (caller.role === 'manager' && parsed.data.role !== 'staff') {
    return NextResponse.json({ error: 'Managers can only invite staff members.' }, { status: 403 })
  }

  const db = supabaseAdmin()

  const planContext = await loadPlanContext(db, caller.businessId)
  if (planContext.status !== 'trial' && planContext.status !== 'active') {
    return NextResponse.json({ error: 'This business is suspended. Contact Home Button to reactivate it.' }, { status: 403 })
  }
  // Seats beyond the owner — manager and staff both count.
  const { count: staffCount } = await db
    .from('business_users')
    .select('user_id', { count: 'exact', head: true })
    .eq('business_id', caller.businessId)
    .neq('role', 'owner')
  if (!canInviteStaff(planContext, staffCount ?? 0)) {
    return NextResponse.json(
      { error: `Your ${planContext.plan} plan allows ${maxStaff(planContext)} staff login(s). Upgrade to invite more.` },
      { status: 403 },
    )
  }

  // P0 admin/client management Part C: one person, one business — a
  // profiles row is keyed by email (upserted in invite.ts), so this
  // catches a re-invite attempt for someone already seated elsewhere
  // without the expensive listUsers() scan invite.ts falls back to.
  const { data: existingProfile } = await db
    .from('profiles')
    .select('user_id')
    .eq('email', parsed.data.email)
    .maybeSingle()
  if (existingProfile) {
    const { data: elsewhere } = await db
      .from('business_users')
      .select('business_id')
      .eq('user_id', existingProfile.user_id as string)
      .neq('business_id', caller.businessId)
      .maybeSingle()
    if (elsewhere) {
      return NextResponse.json({ error: 'This email is already part of another business.' }, { status: 409 })
    }
  }

  const result = await inviteBusinessMember({
    db,
    businessId: caller.businessId,
    email: parsed.data.email,
    fullName: parsed.data.fullName,
    role: parsed.data.role,
    invitedBy: caller.userId,
    redirectOrigin: request.nextUrl.origin,
  })
  if ('error' in result) {
    return NextResponse.json({ error: result.error }, { status: 500 })
  }

  await writeAuditLog(db, {
    actorUserId: caller.userId,
    actorEmail: caller.email,
    actorRole: caller.role,
    action: 'member_invited',
    businessId: caller.businessId,
    targetType: 'business_users',
    metadata: { email: parsed.data.email, role: parsed.data.role },
  })

  return NextResponse.json(result, { status: 201 })
}
