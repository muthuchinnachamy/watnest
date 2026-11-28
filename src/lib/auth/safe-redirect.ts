/**
 * Clamps an arbitrary `?next=` redirect target (password reset,
 * invite links, anything else that bounces through /auth/callback) to
 * a same-origin, root-relative path. Without this, a crafted
 * `next=//evil.com` or `next=/\evil.com` — both of which some
 * browsers normalize to a protocol-relative URL — would silently send
 * an authenticated user off-site right after they prove who they are,
 * the classic post-login open-redirect.
 *
 * Anything that isn't a bare, single-leading-slash path (including a
 * full absolute URL like `https://evil.com`) falls back to `fallback`.
 */
export function safeNextPath(next: string | null | undefined, fallback = '/dashboard'): string {
  if (!next) return fallback
  if (!/^\/(?!\/|\\)/.test(next)) return fallback
  return next
}
