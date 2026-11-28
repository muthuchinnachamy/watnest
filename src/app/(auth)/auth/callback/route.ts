import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { safeNextPath } from '@/lib/auth/safe-redirect'

/**
 * Server-side landing point for every Supabase PKCE `?code=` link —
 * currently password reset (forgot-password/page.tsx sends
 * `redirectTo: /auth/callback?next=/reset-password`), with room for
 * future flows (email change confirmation, etc.) to reuse it by
 * pointing `next` at a different page.
 *
 * Runs server-side (not accept-invite's client-side exchange) so the
 * resulting session lands in httpOnly cookies via the SSR client,
 * consistent with how middleware/server components read it — the
 * recovery session Supabase issues here is a real session, just one
 * `updateUser({ password })` is expected to immediately follow.
 */
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url)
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
