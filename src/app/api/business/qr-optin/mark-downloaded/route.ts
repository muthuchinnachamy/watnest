import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireBusinessAccess } from '@/lib/business/access'

const bodySchema = z.object({ businessId: z.string().uuid().optional() })

/**
 * POST /api/business/qr-optin/mark-downloaded — the QR itself is
 * generated client-side (never persisted), so this is the only
 * signal the onboarding checklist's "opt-in QR downloaded" item
 * (Part H item 2) has to go on — fired alongside the native
 * `<a download>` click in qr-optin-panel.tsx, not instead of it.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const caller = await requireBusinessAccess(supabase, user, parsed.data.businessId ?? null)
  if (!caller) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()
  const { error } = await db
    .from('businesses')
    .update({ qr_downloaded_at: new Date().toISOString() })
    .eq('id', caller.businessId)
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
