import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'
import { getWhatsAppClient } from '@/lib/whatsapp/account-resolver'
import { subscribeApp } from '@/lib/whatsapp/meta-api'

/**
 * POST /api/admin/businesses/[id]/debug/resubscribe — P0 Part G
 * item 4: re-subscribes our app to this WABA's webhooks
 * (subscribed_apps) — the fix for "stopped receiving inbound
 * messages/statuses" when Meta's subscription silently lapses.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: businessId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !isPlatformAdminEmail(user.email)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()
  try {
    const client = await getWhatsAppClient(db, { businessId })
    if (!client.wabaId) {
      return NextResponse.json({ error: 'This account has no waba_id on file' }, { status: 400 })
    }
    await subscribeApp({ wabaId: client.wabaId, accessToken: client.token })
    return NextResponse.json({ ok: true })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Re-subscribe failed' }, { status: 502 })
  }
}
