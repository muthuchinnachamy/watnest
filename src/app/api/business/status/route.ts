import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'

/**
 * GET /api/business/status
 *
 * P0 admin/client management Part B: the dashboard shell calls this
 * on every load (same tick as /api/admin/whoami) to decide whether to
 * show the owner/staff's app or redirect them to the full-screen
 * /suspended blocker. A platform admin has no business_users row of
 * their own, so this naturally returns `business: null` for them and
 * never blocks admin pages. Deliberately DB-light: one membership
 * lookup, one businesses lookup, no join across unrelated tables.
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ business: null })
  }

  const db = supabaseAdmin()

  const { data: membership } = await db
    .from('business_users')
    .select('business_id')
    .eq('user_id', user.id)
    .maybeSingle()
  if (!membership) {
    return NextResponse.json({ business: null })
  }

  const { data: business } = await db
    .from('businesses')
    .select('id, name, status')
    .eq('id', (membership as { business_id: string }).business_id)
    .maybeSingle()

  return NextResponse.json({ business: business ?? null })
}
