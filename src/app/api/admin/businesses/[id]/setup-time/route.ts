import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'
import { computeSetupTime } from '@/lib/packs/setup-time'

/**
 * GET /api/admin/businesses/[id]/setup-time — Part D6's "setup time"
 * metric: hours from this business's industry pack being applied to
 * its first *sent* broadcast. See setup-time.ts for how it's
 * computed (no new column — read from audit_log + broadcasts).
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !isPlatformAdminEmail(user.email)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { id: businessId } = await params
  const db = supabaseAdmin()
  const result = await computeSetupTime(db, businessId)
  return NextResponse.json(result)
}
