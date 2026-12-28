import { NextResponse, type NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireBusinessRole } from '@/lib/business/staff-access'
import { can } from '@/lib/auth/permissions'

/**
 * POST /api/business/staff/[userId]/resend — P0 admin/client
 * management Part C: re-sends the Supabase invite email for a member
 * who hasn't completed accept-invite yet. Only valid while their
 * latest business_invites row is still 'pending' — an active member
 * has nothing to resend.
 *
 * inviteUserByEmail only errors with "already registered" for a
 * CONFIRMED user (invite.ts's comment: re-inviting a prior pilot
 * signup) — for a still-unconfirmed invited user it resends a fresh
 * invite link, which is exactly what this endpoint relies on.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params
  const caller = await requireBusinessRole()
  if (!caller || !can(caller.role, 'team.manage_staff')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()

  const { data: invite } = await db
    .from('business_invites')
    .select('id, email, full_name')
    .eq('business_id', caller.businessId)
    .eq('invited_user_id', userId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!invite) {
    return NextResponse.json({ error: 'No pending invite found for this member' }, { status: 404 })
  }

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin
  const { error } = await db.auth.admin.inviteUserByEmail(invite.email as string, {
    data: { full_name: invite.full_name },
    redirectTo: `${siteUrl}/auth/confirm?next=/accept-invite`,
  })
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
