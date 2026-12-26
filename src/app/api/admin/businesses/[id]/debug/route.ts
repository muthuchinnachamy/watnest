import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'

interface WebhookPayload {
  entry?: { changes?: { field?: string }[] }[]
}

/**
 * GET /api/admin/businesses/[id]/debug — P0 admin/client management
 * Part G item 4: the debug panel's data. Last 50 webhook events (type
 * derived from raw_payload's field name, status, error — never a
 * message body), last 20 broadcast send attempts with their Meta
 * error code/message, and template statuses.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: businessId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !isPlatformAdminEmail(user.email)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()

  const [{ data: webhookEvents }, { data: recipients }, { data: templates }] = await Promise.all([
    db
      .from('webhook_events')
      .select('id, status, error, raw_payload, received_at')
      .eq('business_id', businessId)
      .order('received_at', { ascending: false })
      .limit(50),
    db
      .from('broadcast_recipients')
      .select('id, status, error_code, error_message, updated_at, broadcasts!inner(business_id)')
      .eq('broadcasts.business_id', businessId)
      .not('error_code', 'is', null)
      .order('updated_at', { ascending: false })
      .limit(20),
    db.from('message_templates').select('name, language, status, rejection_reason').eq('business_id', businessId),
  ])

  const events = (webhookEvents ?? []).map((e) => {
    const payload = e.raw_payload as WebhookPayload | null
    return {
      id: e.id,
      type: payload?.entry?.[0]?.changes?.[0]?.field ?? null,
      status: e.status,
      error: e.error,
      received_at: e.received_at,
    }
  })

  return NextResponse.json({
    webhook_events: events,
    send_attempts: recipients ?? [],
    templates: templates ?? [],
  })
}
