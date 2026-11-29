import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'

const acceptInviteSchema = z.object({
  password: z.string().min(6, 'Password must be at least 6 characters'),
})

/**
 * POST /api/auth/accept-invite — finishes an invite (owner/staff,
 * src/lib/business/invite.ts). The client only needs to prove it's
 * carrying the invited user's session (cookies, established by
 * accept-invite/page.tsx exchanging the invite link's code/tokens);
 * everything that actually matters — the password AND the email
 * confirmation — is set here via the service-role Admin API, not the
 * session-bound `supabase.auth.updateUser()` the client used to call
 * directly.
 *
 * Why: `updateUser({password})` depends on the client having
 * correctly resolved a session from the invite link (PKCE `?code=`
 * or implicit `#access_token=`) — if that resolution silently picked
 * up a stale/unrelated session instead (e.g. an admin testing invites
 * in a browser where they're also logged into their own account),
 * the SDK call "succeeds" against the wrong account and the invited
 * user's real account is left with no password change and, per
 * Supabase's invite semantics, often no email confirmation either —
 * exactly the symptom of signInWithPassword later failing with
 * invalid_credentials/email_not_confirmed despite no error ever
 * appearing on screen. Resolving the user id server-side via
 * `getUser()` (which re-validates the JWT with Supabase, unlike
 * reading a possibly-stale `getSession()`) and then setting both
 * fields explicitly via the Admin API removes the dependency on
 * Supabase's invite-link auto-confirm behavior ever having fired
 * correctly in the first place.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null)
  const parsed = acceptInviteSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser()
  if (userError || !user) {
    return NextResponse.json(
      { error: 'No active invite session — the link may have expired or already been used. Ask whoever invited you to send a new one.' },
      { status: 401 },
    )
  }

  const admin = supabaseAdmin()
  const { error: updateError } = await admin.auth.admin.updateUserById(user.id, {
    password: parsed.data.password,
    email_confirm: true,
  })
  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500 })
  }

  // Best-effort — the password/confirmation above is what actually
  // unblocks sign-in; a failure to flip this bookkeeping flag
  // shouldn't fail the whole request.
  await admin
    .from('business_invites')
    .update({ status: 'accepted', accepted_at: new Date().toISOString() })
    .eq('invited_user_id', user.id)
    .eq('status', 'pending')

  return NextResponse.json({ success: true, email: user.email })
}
