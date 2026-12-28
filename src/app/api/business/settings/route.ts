import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireAction } from '@/lib/business/access'
import { writeAuditLog } from '@/lib/audit/log'

const patchSchema = z.object({ staffSeeAllChats: z.boolean() })

/**
 * PATCH /api/business/settings — RBAC v2's 'business.settings'
 * (owner or manager). Currently just the one flag: businesses.
 * staff_see_all_chats (migration 059) — whether a 'staff' viewer's
 * inbox is every conversation in the business (true, the column's
 * default) or only ones assigned to them / unassigned (false). Read
 * directly by the client elsewhere via the "Members can view their
 * businesses" RLS policy; writes go through here so the role check is
 * enforced server-side.
 */
export async function PATCH(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const caller = await requireAction(supabase, user, 'business.settings')
  if (!caller) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }

  const db = supabaseAdmin()
  const { error } = await db
    .from('businesses')
    .update({ staff_see_all_chats: parsed.data.staffSeeAllChats })
    .eq('id', caller.businessId)
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  await writeAuditLog(db, {
    actorUserId: caller.userId,
    actorEmail: user.email ?? null,
    actorRole: caller.isPlatformAdmin ? 'platform_admin' : (caller.role ?? 'owner'),
    action: 'business_settings_changed',
    businessId: caller.businessId,
    targetType: 'businesses',
    targetId: caller.businessId,
    metadata: { staffSeeAllChats: parsed.data.staffSeeAllChats },
  })

  return NextResponse.json({ success: true })
}
