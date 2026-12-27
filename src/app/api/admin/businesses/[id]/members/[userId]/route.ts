import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'

const patchSchema = z
  .object({
    fullName: z.string().trim().min(1).max(200).optional(),
    email: z.string().trim().toLowerCase().email().optional(),
  })
  .refine((data) => data.fullName !== undefined || data.email !== undefined, {
    message: 'Provide at least one field to update',
  })

/**
 * PATCH /api/admin/businesses/[id]/members/[userId] — fixes an
 * onboarding typo in a member's name or login email directly, since
 * nothing else lets an admin change either once the invite's gone
 * out. Scoped to members of THIS business (not an arbitrary user id)
 * via the business_users membership check below.
 *
 * email_confirm: true applies a changed email immediately, bypassing
 * Supabase's normal "confirm from the old address" flow — appropriate
 * here since this is an admin correcting their own mistake, not the
 * user changing their own email, and the old address may itself be
 * wrong (the reason for the fix).
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string; userId: string }> }) {
  const { id: businessId, userId } = await params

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

  const { data: membership } = await db
    .from('business_users')
    .select('id')
    .eq('business_id', businessId)
    .eq('user_id', userId)
    .maybeSingle()
  if (!membership) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  if (parsed.data.email !== undefined) {
    const { error: authErr } = await db.auth.admin.updateUserById(userId, {
      email: parsed.data.email,
      email_confirm: true,
    })
    if (authErr) {
      return NextResponse.json({ error: authErr.message }, { status: 500 })
    }
  }

  const profileUpdates: { full_name?: string; email?: string } = {}
  if (parsed.data.fullName !== undefined) profileUpdates.full_name = parsed.data.fullName
  if (parsed.data.email !== undefined) profileUpdates.email = parsed.data.email
  if (Object.keys(profileUpdates).length > 0) {
    const { error: profileErr } = await db.from('profiles').update(profileUpdates).eq('user_id', userId)
    if (profileErr) {
      return NextResponse.json({ error: profileErr.message }, { status: 500 })
    }
  }

  await db.from('audit_log').insert({
    admin_user_id: user.id,
    admin_email: user.email,
    action: 'admin_updated_member',
    target_business_id: businessId,
    metadata: { user_id: userId, full_name: parsed.data.fullName ?? null, email: parsed.data.email ?? null },
  })

  return NextResponse.json({ success: true })
}
