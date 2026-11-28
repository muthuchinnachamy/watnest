import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'

/**
 * GET /api/admin/whoami
 *
 * Cheap, DB-free admin flag for UI chrome (sidebar "Admin" link,
 * header business switcher) — just the session email against
 * PLATFORM_ADMIN_EMAILS. Not an access-control boundary itself; every
 * /api/admin/* route re-checks this independently before touching
 * cross-business data.
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  return NextResponse.json({ isAdmin: isPlatformAdminEmail(user?.email) })
}
