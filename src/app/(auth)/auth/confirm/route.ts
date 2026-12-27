import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { safeNextPath } from '@/lib/auth/safe-redirect'
import type { EmailOtpType } from '@supabase/supabase-js'

/**
 * Server-side landing point for Supabase's `token_hash` email-action
 * links (invite.html, reset-password.html) — verifyOtp() here is
 * stateless, unlike /auth/callback's exchangeCodeForSession, which
 * needs a PKCE code verifier cookie from the browser that originally
 * requested the code. That verifier never exists for an invite link
 * (the admin requested it, not the recipient) and often doesn't for a
 * password reset either, if it's opened on a different device/browser
 * than the one that asked for it — the bug behind invite/reset links
 * silently bouncing to /login instead of landing on the set-password
 * page.
 */
export async function GET(request: Request) {
  const { searchParams, origin: requestOrigin } = new URL(request.url)
  // Prefer the configured site URL over the request's own origin — a
  // reverse proxy that doesn't forward the Host header (missing
  // `proxy_set_header Host $host;`) makes Next.js see its own internal
  // bind address (e.g. localhost:3100) as the origin, sending the
  // final redirect there instead of the public domain.
  const origin = process.env.NEXT_PUBLIC_SITE_URL || requestOrigin
  const token_hash = searchParams.get('token_hash')
  const type = searchParams.get('type') as EmailOtpType | null
  const next = safeNextPath(searchParams.get('next'))

  if (token_hash && type) {
    const supabase = await createClient()
    const { error } = await supabase.auth.verifyOtp({ type, token_hash })
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`)
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth_confirm_failed`)
}
