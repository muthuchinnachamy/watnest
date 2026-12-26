import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'

/**
 * GET/POST /api/business/welcome-status — backs the first-login
 * welcome screen (P0 admin/client management Part H item 3).
 * welcome_seen_at (migration 056) is scoped to the business_users
 * row, not the business — it's "has this person seen it", not
 * "has this business been welcomed".
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data } = await supabase
    .from('business_users')
    .select('welcome_seen_at')
    .eq('user_id', user.id)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()

  return NextResponse.json({ seen: !!data?.welcome_seen_at })
}

export async function POST() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const db = supabaseAdmin()
  const { data: membership } = await db
    .from('business_users')
    .select('business_id')
    .eq('user_id', user.id)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (!membership) {
    return NextResponse.json({ error: 'No business found' }, { status: 404 })
  }

  const { error } = await db
    .from('business_users')
    .update({ welcome_seen_at: new Date().toISOString() })
    .eq('user_id', user.id)
    .eq('business_id', membership.business_id as string)
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
