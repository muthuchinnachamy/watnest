/**
 * Platform admin = an email listed in PLATFORM_ADMIN_EMAILS (comma-
 * separated). Deliberately not a DB column (migration 024's
 * profiles.role='admin' flag is superseded by this) — an env
 * allow-list needs no migration to add/remove an admin and the check
 * can run in middleware from the session's email alone, no DB round
 * trip.
 */
export function isPlatformAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const allowList = getPlatformAdminEmails();
  return allowList.includes(email.trim().toLowerCase());
}

export function getPlatformAdminEmails(): string[] {
  const raw = process.env.PLATFORM_ADMIN_EMAILS ?? '';
  return raw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 0);
}
