import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Guards the fix for "Settings -> Opt-in QR doesn't generate in
 * production": a user-facing feature read the legacy single-account
 * whatsapp_config table instead of resolving the business's
 * whatsapp_accounts row, so it silently had no number for any
 * business connected via Connect Number. Every genuinely legacy
 * reader is listed below; anything else querying whatsapp_config is
 * the same bug recurring and must fail this test.
 */
const ALLOWED_FILES = new Set([
  // The legacy single-account CRUD API itself (Settings -> WhatsApp
  // Config, gated behind LEGACY_WHATSAPP_CONFIG since the prod
  // quick-fixes batch) — inherently reads/writes this table.
  'src/app/api/whatsapp/config/route.ts',
  // The legacy form component that calls the API above.
  'src/components/settings/whatsapp-config.tsx',
  // The webhook GET verify-token challenge's dev/local fallback, used
  // only when WHATSAPP_WEBHOOK_VERIFY_TOKEN is unset — orthogonal to
  // "which number does this business send/receive on", not part of
  // this bug class.
  'src/app/api/whatsapp/webhook/route.ts',
])

// This file lives at src/lib/whatsapp/ — repo root is three directories up.
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

const QUERY_RE = /\.from\((['"])whatsapp_config\1\)/

function listSourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.next') continue
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      out.push(...listSourceFiles(full))
    } else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.(ts|tsx)$/.test(entry)) {
      out.push(full)
    }
  }
  return out
}

describe('whatsapp_config is only queried from the allow-listed legacy files', () => {
  it('no other source file calls .from(\'whatsapp_config\')', () => {
    const offenders: string[] = []
    for (const file of listSourceFiles(join(REPO_ROOT, 'src'))) {
      const rel = relative(REPO_ROOT, file).split('\\').join('/')
      if (ALLOWED_FILES.has(rel)) continue
      const content = readFileSync(file, 'utf8')
      if (QUERY_RE.test(content)) offenders.push(rel)
    }
    expect(offenders).toEqual([])
  })

  it('the allow-list itself still matches a real file (catches a stale/renamed entry)', () => {
    for (const rel of ALLOWED_FILES) {
      expect(() => readFileSync(join(REPO_ROOT, rel), 'utf8')).not.toThrow()
    }
  })
})
