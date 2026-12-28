import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireBusinessRole } from '@/lib/business/staff-access'
import { countOwners } from '@/lib/business/roles'
import { can, type BusinessRole } from '@/lib/auth/permissions'
import { writeAuditLog } from '@/lib/audit/log'

const LAST_OWNER_ERROR = 'A business must always have at least one owner.'
const MANAGER_SCOPE_ERROR = 'Managers can only manage staff members, not owners or other managers.'

const roleSchema = z.object({ role: z.enum(['owner', 'manager', 'staff']) })

async function requireTargetMembership(db: ReturnType<typeof supabaseAdmin>, businessId: string, userId: string) {
  const { data } = await db
    .from('business_users')
    .select('user_id, role')
    .eq('business_id', businessId)
    .eq('user_id', userId)
    .maybeSingle()
  return data as { user_id: string; role: BusinessRole } | null
}

/**
 * PATCH /api/business/staff/[userId] — P0 admin/client management
 * Part C: owner changes a team member's role. Blocked only when it
 * would leave the business with zero owners (countOwners, shared
 * with the DELETE handler below).
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params
  const caller = await requireBusinessRole()
  if (!caller || !can(caller.role, 'team.manage_staff')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const parsed = roleSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }

  const db = supabaseAdmin()
  const target = await requireTargetMembership(db, caller.businessId, userId)
  if (!target) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  // A manager's reach is team.manage_staff only — never team.manage_all
  // (promoting to manager/owner, or touching an existing owner/manager
  // row) — that stays owner-only.
  if (caller.role === 'manager' && (target.role !== 'staff' || parsed.data.role !== 'staff')) {
    return NextResponse.json({ error: MANAGER_SCOPE_ERROR }, { status: 403 })
  }

  if (target.role === 'owner' && parsed.data.role !== 'owner' && (await countOwners(db, caller.businessId)) <= 1) {
    return NextResponse.json({ error: LAST_OWNER_ERROR }, { status: 409 })
  }

  const { error } = await db
    .from('business_users')
    .update({ role: parsed.data.role })
    .eq('business_id', caller.businessId)
    .eq('user_id', userId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  await writeAuditLog(db, {
    actorUserId: caller.userId,
    actorEmail: caller.email,
    actorRole: caller.role,
    action: 'member_role_changed',
    businessId: caller.businessId,
    targetType: 'business_users',
    targetId: userId,
    metadata: { from: target.role, to: parsed.data.role },
  })

  return NextResponse.json({ success: true })
}

/**
 * DELETE /api/business/staff/[userId] — removes a team member.
 * Doubles as "revoke pending invite": if the member never finished
 * accept-invite (their business_invites row is still 'pending'), that
 * row is marked 'revoked' instead of left dangling — same action,
 * the invite's own status records which case it was.
 */
export async function DELETE(_request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params
  const caller = await requireBusinessRole()
  if (!caller || !can(caller.role, 'team.manage_staff')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()
  const target = await requireTargetMembership(db, caller.businessId, userId)
  if (!target) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  if (caller.role === 'manager' && target.role !== 'staff') {
    return NextResponse.json({ error: MANAGER_SCOPE_ERROR }, { status: 403 })
  }

  if (target.role === 'owner' && (await countOwners(db, caller.businessId)) <= 1) {
    return NextResponse.json({ error: LAST_OWNER_ERROR }, { status: 409 })
  }

  const { error } = await db.from('business_users').delete().eq('business_id', caller.businessId).eq('user_id', userId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  await db
    .from('business_invites')
    .update({ status: 'revoked' })
    .eq('business_id', caller.businessId)
    .eq('invited_user_id', userId)
    .eq('status', 'pending')

  await writeAuditLog(db, {
    actorUserId: caller.userId,
    actorEmail: caller.email,
    actorRole: caller.role,
    action: 'member_removed',
    businessId: caller.businessId,
    targetType: 'business_users',
    targetId: userId,
    metadata: { role: target.role },
  })

  return NextResponse.json({ success: true })
}
