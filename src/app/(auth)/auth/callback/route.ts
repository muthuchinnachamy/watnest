import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { safeNextPath } from '@/lib/auth/safe-redirect'

/**
 * Server-side landing point for a Supabase PKCE `?code=` link.
 * Password reset and invite now go through /auth/confirm's
 * token_hash + verifyOtp instead (exchangeCodeForSession needs a
 * PKCE code verifier cookie from the browser that originally made the
 * request, which never exists for an invite and often doesn't for a
 * reset opened on a different device) — this route is kept for any
 * future flow that does originate client-side in the same browser,
 * e.g. email change confirmation, by pointing `next` at a page.
 *
 * Runs server-side (not accept-invite's client-side exchange) so the
 * resulting session lands in httpOnly cookies via the SSR client,
 * consistent with how middleware/server components read it — the
 * recovery session Supabase issues here is a real session, just one
 * `updateUser({ password })` is expected to immediately follow.
 */
export async function GET(request: Request) {
  const { searchParams, origin: requestOrigin } = new URL(request.url)
  // See /auth/confirm's route.ts for why NEXT_PUBLIC_SITE_URL wins
  // over the request's own origin.
  const origin = process.env.NEXT_PUBLIC_SITE_URL || requestOrigin
  const code = searchParams.get('code')
  const next = safeNextPath(searchParams.get('next'))

  if (code) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`)
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`)
}
