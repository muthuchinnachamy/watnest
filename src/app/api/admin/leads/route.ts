import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'
import { getDemoBusinessId } from '@/lib/leads/demo-business'

async function requireAdmin(): Promise<boolean> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return !!user && isPlatformAdminEmail(user.email)
}

/**
 * GET /api/admin/leads — Watnest's own sales pipeline (M1-5 item 3).
 * Platform-admin-only, same guard pattern as /api/admin/businesses.
 * Returns every lead on the Watnest Demo business plus its staff
 * roster (for the assignee dropdown — "sales users" are staff of
 * that one business, nothing more).
 */
export async function GET() {
  if (!(await requireAdmin())) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const demoBusinessId = getDemoBusinessId()
  if (!demoBusinessId) {
    return NextResponse.json({ leads: [], staff: [], configured: false })
  }

  const db = supabaseAdmin()

  const { data: leads, error } = await db
    .from('leads')
    .select('*')
    .eq('business_id', demoBusinessId)
    .order('created_at', { ascending: false })
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const assigneeIds = [...new Set((leads ?? []).map((l) => l.assignee_user_id as string | null).filter(Boolean))]
  const { data: assigneeProfiles } = assigneeIds.length
    ? await db.from('profiles').select('id, full_name, email').in('id', assigneeIds)
    : { data: [] }
  const assigneeById = new Map((assigneeProfiles ?? []).map((p) => [p.id as string, p]))

  const { data: staffRows } = await db.from('business_users').select('user_id').eq('business_id', demoBusinessId)
  const staffUserIds = (staffRows ?? []).map((r) => r.user_id as string)
  const { data: staffProfiles } = staffUserIds.length
    ? await db.from('profiles').select('id, full_name, email').in('user_id', staffUserIds)
    : { data: [] }

  return NextResponse.json({
    configured: true,
    leads: (leads ?? []).map((l) => ({
      ...l,
      assignee: l.assignee_user_id ? assigneeById.get(l.assignee_user_id as string) ?? null : null,
    })),
    staff: staffProfiles ?? [],
  })
}
