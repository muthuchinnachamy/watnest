import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { writeAuditLog } from '@/lib/audit/log'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'

/**
 * POST /api/auth/log-login — P0 admin/client management Part F item
 * 2 ("log at least: login"). Supabase Auth itself has no server-side
 * hook point in this app (sign-in happens client-side via
 * supabase.auth.signInWithPassword), so the login page fires this
 * once right after a successful sign-in instead.
 */
export async function POST() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const db = supabaseAdmin()
  const { data: membership } = await supabase
    .from('business_users')
    .select('business_id, role')
    .eq('user_id', user.id)
    .maybeSingle()

  await writeAuditLog(db, {
    actorUserId: user.id,
    actorEmail: user.email ?? null,
    actorRole: isPlatformAdminEmail(user.email) ? 'platform_admin' : ((membership?.role as 'owner' | 'staff' | undefined) ?? 'owner'),
    action: 'login',
    businessId: (membership?.business_id as string | undefined) ?? null,
  })

  return NextResponse.json({ ok: true })
}
