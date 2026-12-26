import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'

async function requireAdmin(): Promise<boolean> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return !!user && isPlatformAdminEmail(user.email)
}

/**
 * GET /api/admin/errors — P0 admin/client management Part E item 4:
 * the Admin → Errors page's data source, and also where the sidebar's
 * error-count badge reads from. Platform-admin-only, same boundary
 * pattern as /api/admin/businesses — admin cross-business reads go
 * through a service-role route with an explicit check, not RLS
 * (migration 024's established convention, carried into migration
 * 053's app_errors policy comment).
 *
 * Optional filters: businessId, source, since (ISO date) — all via
 * query params so the page's filter UI maps straight onto them.
 */
export async function GET(request: NextRequest) {
  if (!(await requireAdmin())) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { searchParams } = new URL(request.url)
  const businessId = searchParams.get('businessId')
  const source = searchParams.get('source')
  const since = searchParams.get('since')
  const limit = Math.min(Number(searchParams.get('limit')) || 100, 500)

  const db = supabaseAdmin()
  let query = db
    .from('app_errors')
    .select('id, business_id, source, code, message, context, occurred_at')
    .order('occurred_at', { ascending: false })
    .limit(limit)
  // Sidebar badge (use-admin-error-count.ts) just needs a count, not
  // rows — head:true skips the row fetch for that call.
  let countQuery = db.from('app_errors').select('id', { count: 'exact', head: true })

  if (businessId) {
    query = query.eq('business_id', businessId)
    countQuery = countQuery.eq('business_id', businessId)
  }
  if (source) {
    query = query.eq('source', source)
    countQuery = countQuery.eq('source', source)
  }
  if (since) {
    query = query.gte('occurred_at', since)
    countQuery = countQuery.gte('occurred_at', since)
  }

  const [{ data: errors, error }, { count }] = await Promise.all([query, countQuery])
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const businessIds = [...new Set((errors ?? []).map((e) => e.business_id as string | null).filter(Boolean))]
  const { data: businesses } = businessIds.length
    ? await db.from('businesses').select('id, name').in('id', businessIds)
    : { data: [] }
  const nameById = new Map((businesses ?? []).map((b) => [b.id as string, b.name as string]))

  return NextResponse.json({
    errors: (errors ?? []).map((e) => ({ ...e, business_name: nameById.get(e.business_id as string) ?? null })),
    count: count ?? 0,
  })
}
