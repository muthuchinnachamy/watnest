import type { SupabaseClient } from '@supabase/supabase-js'
import type { BusinessRole } from './roles'

/**
 * Invites someone to a business by email and links them in
 * business_users with the given role. Shared by the admin "create
 * business" owner invite and the owner-facing "invite staff" flow —
 * same Supabase magic-link invite mechanism, only the role and who's
 * allowed to call it differ.
 *
 * If the email already belongs to an auth user (e.g. re-inviting after
 * a previous pilot signup), skips the invite email and links them
 * directly — inviteUserByEmail errors on an existing address, and
 * that's a normal case here, not a failure to surface to the caller.
 */
export async function inviteBusinessMember(args: {
  db: SupabaseClient
  businessId: string
  email: string
  fullName: string
  role: BusinessRole
  invitedBy: string
  redirectOrigin: string
}): Promise<{ user_id: string; invited: boolean } | { error: string }> {
  const { db, businessId, email, fullName, role, invitedBy, redirectOrigin } = args

  // Prefer the configured site URL over the request's own origin —
  // behind a proxy that doesn't forward Host/X-Forwarded-* correctly,
  // request.nextUrl.origin can resolve to the app's internal bind
  // address instead of the public domain, silently breaking this link.
  // (The actual invite-email link is now built from token_hash by
  // supabase/email-templates/invite.html, not from this redirectTo —
  // but Supabase still validates it against the project's Redirect
  // URLs allow-list, so it still needs to be a real, public URL.)
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || redirectOrigin
  const invite = await db.auth.admin.inviteUserByEmail(email, {
    data: { full_name: fullName },
    redirectTo: `${siteUrl}/auth/confirm?next=/accept-invite`,
  })

  let userId: string
  let invited: boolean
  if (invite.error) {
    const { data: existing } = await db.auth.admin.listUsers({ page: 1, perPage: 1000 })
    const match = existing?.users.find((u) => u.email?.toLowerCase() === email)
    if (!match) {
      return { error: invite.error.message }
    }
    userId = match.id
    invited = false
  } else {
    userId = invite.data.user.id
    invited = true

    await db.from('profiles').upsert(
      { user_id: userId, full_name: fullName, email, role: 'user' },
      { onConflict: 'user_id' },
    )
  }

  await db.from('business_users').insert({ business_id: businessId, user_id: userId, role })
  await db.from('business_invites').insert({
    business_id: businessId,
    email,
    full_name: fullName,
    role,
    invited_by: invitedBy,
    invited_user_id: userId,
    status: invited ? 'pending' : 'accepted',
    accepted_at: invited ? null : new Date().toISOString(),
  })

  return { user_id: userId, invited }
}
