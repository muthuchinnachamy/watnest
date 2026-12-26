import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'

/** POST /api/admin/support-sessions/[id]/end — P0 Part G: explicit
 *  "End support session" button. A session left running just expires
 *  on its own (expires_at) — this only exists so Stop is audit-logged
 *  with its own timestamp instead of being inferred later. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: sessionId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !isPlatformAdminEmail(user.email)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()
  const { data: session, error } = await db
    .from('support_sessions')
    .update({ ended_at: new Date().toISOString() })
    .eq('id', sessionId)
    .is('ended_at', null)
    .select('id, business_id')
    .maybeSingle()

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  if (!session) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  await db.from('audit_log').insert({
    admin_user_id: user.id,
    admin_email: user.email,
    action: 'support_session_ended',
    target_business_id: session.business_id,
    metadata: { session_id: session.id },
  })

  return NextResponse.json({ ok: true })
}
