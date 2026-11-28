import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { inviteBusinessMember } from '@/lib/business/invite'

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

/**
 * GET /api/business/staff — the owner's team roster (M1-2 item 4:
 * "Owner can invite staff").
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

  return NextResponse.json({
    members: (roster ?? []).map((r) => ({
      user_id: r.user_id,
      role: r.role,
      created_at: r.created_at,
      full_name: profileByUserId.get(r.user_id as string)?.full_name ?? null,
      email: profileByUserId.get(r.user_id as string)?.email ?? null,
    })),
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
