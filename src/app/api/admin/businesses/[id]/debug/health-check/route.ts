import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'
import { getWhatsAppClient } from '@/lib/whatsapp/account-resolver'
import { getPhoneNumberStatus } from '@/lib/whatsapp/meta-api'

/**
 * POST /api/admin/businesses/[id]/debug/health-check — P0 Part G
 * item 4: calls Graph for phone status/quality/messaging limit.
 * Token is read by getWhatsAppClient and used server-side only — it
 * never appears in the response.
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
    const status = await getPhoneNumberStatus({ phoneNumberId: client.phoneNumberId, accessToken: client.token })
    return NextResponse.json({ status })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Health check failed' }, { status: 502 })
  }
}
