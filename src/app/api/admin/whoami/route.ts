import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'

/**
 * GET /api/admin/whoami
 *
 * Cheap, DB-free admin flag for UI chrome (sidebar "Admin" link,
 * header business switcher) — just the session email against
 * PLATFORM_ADMIN_EMAILS. Not an access-control boundary itself; every
 * /api/admin/* route re-checks this independently before touching
 * cross-business data.
 *
 * Also carries `showLegacyWhatsappConfig`: the legacy Settings →
 * "WhatsApp Config" tab is hidden for everyone unless
 * LEGACY_WHATSAPP_CONFIG=true, except a platform admin always sees it
 * (they're the ones who'd need it to debug an old single-account
 * setup). "Connect Number" is the only connect path otherwise.
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const isAdmin = isPlatformAdminEmail(user?.email)

  return NextResponse.json({
    isAdmin,
    showLegacyWhatsappConfig: isAdmin || process.env.LEGACY_WHATSAPP_CONFIG === 'true',
  })
}
