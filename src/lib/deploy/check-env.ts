/**
 * Pure validation of every environment variable WACRM needs in
 * production — pulled out of scripts/check-env.ts (the CLI entry
 * point `npm run check:env` calls) so the rules themselves are
 * unit-testable with plain Vitest. Never returns or logs an actual
 * value: callers get a name, a status, and a one-line reason only.
 */

export type EnvCheckStatus = 'ok' | 'missing' | 'invalid'

export interface EnvCheckResult {
  name: string
  status: EnvCheckStatus
  message: string
}

export interface CheckEnvSummary {
  ok: boolean
  results: EnvCheckResult[]
}

const HEX_64 = /^[0-9a-f]{64}$/i
const NUMERIC = /^\d+$/
const EMAIL_LIST = /^[^\s,@]+@[^\s,@]+\.[^\s,@]+(\s*,\s*[^\s,@]+@[^\s,@]+\.[^\s,@]+)*$/

function isValidUrl(value: string): boolean {
  try {
    new URL(value)
    return true
  } catch {
    return false
  }
}

function required(
  env: NodeJS.ProcessEnv,
  name: string,
  validate?: (value: string) => string | null,
): EnvCheckResult {
  const value = env[name]
  if (!value) return { name, status: 'missing', message: 'required but not set' }
  const err = validate?.(value)
  if (err) return { name, status: 'invalid', message: err }
  return { name, status: 'ok', message: 'set' }
}

function optional(
  env: NodeJS.ProcessEnv,
  name: string,
  validate?: (value: string) => string | null,
): EnvCheckResult {
  const value = env[name]
  if (!value) return { name, status: 'ok', message: 'not set (optional)' }
  const err = validate?.(value)
  if (err) return { name, status: 'invalid', message: err }
  return { name, status: 'ok', message: 'set' }
}

/**
 * Runs every check and returns a flat list plus an overall pass/fail.
 * Defaults to the real `process.env` so the CLI can call it with no
 * arguments; tests pass a synthetic env object instead.
 */
export function checkEnv(env: NodeJS.ProcessEnv = process.env): CheckEnvSummary {
  const results: EnvCheckResult[] = [
    required(env, 'NEXT_PUBLIC_SUPABASE_URL', (v) => (isValidUrl(v) ? null : 'must be a valid URL')),
    required(env, 'NEXT_PUBLIC_SUPABASE_ANON_KEY', (v) => (v.length < 20 ? 'looks too short to be a real key' : null)),
    required(env, 'SUPABASE_SERVICE_ROLE_KEY', (v) => (v.length < 20 ? 'looks too short to be a real key' : null)),
    required(env, 'ENCRYPTION_KEY', (v) => (HEX_64.test(v) ? null : 'must be exactly 64 hex characters (32 bytes) — generate with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"')),
    required(env, 'META_APP_SECRET', (v) => (v.length < 10 ? 'looks too short to be a real Meta App Secret' : null)),
    required(env, 'WHATSAPP_SYSTEM_TOKEN', (v) => (v.length < 10 ? 'looks too short to be a real token' : null)),
    required(env, 'META_APP_ID', (v) => (NUMERIC.test(v) ? null : 'should be numeric (Meta App ID, from developers.facebook.com)')),
    required(env, 'WHATSAPP_WEBHOOK_VERIFY_TOKEN', (v) => (v.length < 8 ? 'should be a longer, hard-to-guess string' : null)),
    required(env, 'CRON_SECRET', (v) => (v.length < 16 ? 'should be a long random string — generate with: openssl rand -hex 32' : null)),

    optional(env, 'NEXT_PUBLIC_SITE_URL', (v) => {
      if (!isValidUrl(v)) return 'must be a valid URL'
      return v.endsWith('/') ? 'should not have a trailing slash' : null
    }),
    optional(env, 'PLATFORM_ADMIN_EMAILS', (v) => (EMAIL_LIST.test(v) ? null : 'should be a comma-separated list of email addresses')),
    optional(env, 'AUTOMATION_CRON_SECRET'),

    // STATUS.md open item 3 — Coexistence + in-app Embedded Signup,
    // behind ES_ENABLED until tested in Meta's dashboard (Part 1 of
    // docs/Phase0/COEXISTENCE_EMBEDDED_SIGNUP.md). NEXT_PUBLIC_META_APP_ID
    // is deliberately separate from the server-only META_APP_ID — the
    // FB JS SDK needs it client-side.
    optional(env, 'ES_ENABLED'),
    optional(env, 'NEXT_PUBLIC_ES_ENABLED'),
    optional(env, 'NEXT_PUBLIC_META_APP_ID', (v) => (NUMERIC.test(v) ? null : 'should be numeric (Meta App ID)')),
    optional(env, 'NEXT_PUBLIC_META_ES_CONFIG_ID', (v) => (NUMERIC.test(v) ? null : 'should be numeric (Embedded Signup config_id)')),
    optional(env, 'COEX_MPS', (v) => (NUMERIC.test(v) && Number(v) >= 1 && Number(v) <= 20 ? null : 'should be a number between 1 and 20')),

    // Safety invariant, not a presence check — this one must be
    // ABSENT (or not "true") in production, the opposite of every
    // other entry above.
    env.ALLOW_ENV_WHATSAPP_FALLBACK?.toLowerCase() === 'true'
      ? {
          name: 'ALLOW_ENV_WHATSAPP_FALLBACK',
          status: 'invalid' as const,
          message: 'must not be "true" in production — this bypasses per-business WhatsApp account resolution (src/lib/whatsapp/account-resolver.ts)',
        }
      : { name: 'ALLOW_ENV_WHATSAPP_FALLBACK', status: 'ok' as const, message: 'unset/false (correct for production)' },
  ]

  return { ok: results.every((r) => r.status === 'ok'), results }
}
