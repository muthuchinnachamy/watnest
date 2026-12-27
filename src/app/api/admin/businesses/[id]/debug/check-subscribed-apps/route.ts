import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'
import { getWhatsAppClient } from '@/lib/whatsapp/account-resolver'
import { getSubscribedApps } from '@/lib/whatsapp/meta-api'

/**
 * POST /api/admin/businesses/[id]/debug/check-subscribed-apps —
 * webhook diagnostics (STATUS.md open item 1): lists every app
 * subscribed to this WABA's webhooks and flags any app id other than
 * our own `META_APP_ID` — the usual cause of "inbound never arrives"
 * or "signature mismatch" on a WABA that was set up through a
 * different (often legacy/dev) Meta app.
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
    const apps = await getSubscribedApps({ wabaId: client.wabaId, accessToken: client.token })
    const ourAppId = process.env.META_APP_ID
    const otherApps = apps.filter((a) => a.whatsapp_business_api_data?.id !== ourAppId)
    return NextResponse.json({
      apps: apps.map((a) => ({
        id: a.whatsapp_business_api_data?.id ?? null,
        name: a.whatsapp_business_api_data?.name ?? null,
      })),
      warning:
        otherApps.length > 0
          ? 'An app other than ours is subscribed to this WABA — it may be receiving (or signing) webhooks instead of us.'
          : apps.length === 0
            ? 'No app is subscribed to this WABA — inbound webhooks will never arrive until one is.'
            : null,
    })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Check subscribed apps failed' },
      { status: 502 },
    )
  }
}
