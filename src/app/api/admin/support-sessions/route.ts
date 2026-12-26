import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'

const SESSION_MINUTES = 30

/**
 * POST /api/admin/support-sessions { businessId }
 * GET  /api/admin/support-sessions?businessId=...
 *
 * P0 admin/client management Part G: start, or resume, an "Open as
 * support (read-only)" session. GET returns the current active
 * (not expired, not ended) session for a business, if any — the
 * Support view page calls this first so a page refresh within the
 * same visit resumes the existing session's countdown instead of
 * starting (and audit-logging) a new one every time.
 */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !isPlatformAdminEmail(user.email)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = await request.json().catch(() => ({}))
  const businessId = typeof body?.businessId === 'string' ? body.businessId : null
  if (!businessId) {
    return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
  }

  const db = supabaseAdmin()
  const startedAt = new Date()
  const expiresAt = new Date(startedAt.getTime() + SESSION_MINUTES * 60 * 1000)

  const { data: session, error } = await db
    .from('support_sessions')
    .insert({
      business_id: businessId,
      admin_user_id: user.id,
      admin_email: user.email,
      started_at: startedAt.toISOString(),
      expires_at: expiresAt.toISOString(),
    })
    .select('id, business_id, started_at, expires_at')
    .single()

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  await db.from('audit_log').insert({
    admin_user_id: user.id,
    admin_email: user.email,
    action: 'support_session_started',
    target_business_id: businessId,
    metadata: { session_id: session.id },
  })

  return NextResponse.json({ session })
}

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !isPlatformAdminEmail(user.email)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const businessId = new URL(request.url).searchParams.get('businessId')
  if (!businessId) {
    return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
  }

  const db = supabaseAdmin()
  const { data: session } = await db
    .from('support_sessions')
    .select('id, business_id, started_at, expires_at')
    .eq('business_id', businessId)
    .is('ended_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  return NextResponse.json({ session: session ?? null })
}
