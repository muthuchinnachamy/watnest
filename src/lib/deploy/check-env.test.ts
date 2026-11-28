import { describe, it, expect } from 'vitest'
import { checkEnv } from './check-env'

const VALID_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  NEXT_PUBLIC_SUPABASE_URL: 'https://xyzcompany.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'a'.repeat(40),
  SUPABASE_SERVICE_ROLE_KEY: 'b'.repeat(40),
  ENCRYPTION_KEY: '0'.repeat(64),
  META_APP_SECRET: 'c'.repeat(32),
  WHATSAPP_SYSTEM_TOKEN: 'd'.repeat(40),
  META_APP_ID: '123456789012345',
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'e'.repeat(20),
  CRON_SECRET: 'f'.repeat(32),
}

describe('checkEnv', () => {
  it('passes with a fully valid production env', () => {
    const { ok, results } = checkEnv(VALID_ENV)
    expect(ok).toBe(true)
    expect(results.every((r) => r.status === 'ok')).toBe(true)
  })

  it('flags every required var missing from an empty env', () => {
    const { ok, results } = checkEnv({ NODE_ENV: 'test' })
    expect(ok).toBe(false)
    const missing = results.filter((r) => r.status === 'missing').map((r) => r.name)
    expect(missing).toEqual(
      expect.arrayContaining([
        'NEXT_PUBLIC_SUPABASE_URL',
        'NEXT_PUBLIC_SUPABASE_ANON_KEY',
        'SUPABASE_SERVICE_ROLE_KEY',
        'ENCRYPTION_KEY',
        'META_APP_SECRET',
        'WHATSAPP_SYSTEM_TOKEN',
        'META_APP_ID',
        'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
        'CRON_SECRET',
      ]),
    )
  })

  it('rejects an ENCRYPTION_KEY that is not exactly 64 hex chars', () => {
    const { ok, results } = checkEnv({ ...VALID_ENV, ENCRYPTION_KEY: 'too-short' })
    expect(ok).toBe(false)
    expect(results.find((r) => r.name === 'ENCRYPTION_KEY')?.status).toBe('invalid')
  })

  it('rejects a non-numeric META_APP_ID', () => {
    const { results } = checkEnv({ ...VALID_ENV, META_APP_ID: 'not-a-number' })
    expect(results.find((r) => r.name === 'META_APP_ID')?.status).toBe('invalid')
  })

  it('rejects an invalid NEXT_PUBLIC_SUPABASE_URL', () => {
    const { results } = checkEnv({ ...VALID_ENV, NEXT_PUBLIC_SUPABASE_URL: 'not-a-url' })
    expect(results.find((r) => r.name === 'NEXT_PUBLIC_SUPABASE_URL')?.status).toBe('invalid')
  })

  it('fails when ALLOW_ENV_WHATSAPP_FALLBACK=true', () => {
    const { ok, results } = checkEnv({ ...VALID_ENV, ALLOW_ENV_WHATSAPP_FALLBACK: 'true' })
    expect(ok).toBe(false)
    expect(results.find((r) => r.name === 'ALLOW_ENV_WHATSAPP_FALLBACK')?.status).toBe('invalid')
  })

  it('passes when ALLOW_ENV_WHATSAPP_FALLBACK is unset or false', () => {
    expect(checkEnv(VALID_ENV).ok).toBe(true)
    expect(checkEnv({ ...VALID_ENV, ALLOW_ENV_WHATSAPP_FALLBACK: 'false' }).ok).toBe(true)
  })

  it('treats NEXT_PUBLIC_SITE_URL / PLATFORM_ADMIN_EMAILS / AUTOMATION_CRON_SECRET as optional', () => {
    expect(checkEnv(VALID_ENV).ok).toBe(true)
  })

  it('rejects a malformed PLATFORM_ADMIN_EMAILS when it is set', () => {
    const { results } = checkEnv({ ...VALID_ENV, PLATFORM_ADMIN_EMAILS: 'not an email list' })
    expect(results.find((r) => r.name === 'PLATFORM_ADMIN_EMAILS')?.status).toBe('invalid')
  })

  it('accepts a well-formed PLATFORM_ADMIN_EMAILS list', () => {
    const { results } = checkEnv({ ...VALID_ENV, PLATFORM_ADMIN_EMAILS: 'a@b.com, c@d.com' })
    expect(results.find((r) => r.name === 'PLATFORM_ADMIN_EMAILS')?.status).toBe('ok')
  })

  it('never includes the actual value of a secret in its messages', () => {
    const SECRET_VALUE = 'super-secret-value-should-never-appear'
    const { results } = checkEnv({ ...VALID_ENV, META_APP_SECRET: SECRET_VALUE })
    for (const r of results) {
      expect(r.message).not.toContain(SECRET_VALUE)
    }
  })
})
