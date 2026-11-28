import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import pkg from '../../../../package.json'

/**
 * GET /api/health — unauthenticated liveness/readiness probe for the
 * production deploy (Vercel health checks, an uptime monitor, or a
 * manual post-deploy curl). Deliberately returns no secrets: just
 * whether the process is up and whether it can reach the database,
 * plus a version string to confirm which build is actually live.
 *
 * `version` prefers Vercel's auto-injected commit SHA (so two deploys
 * of the same package.json version are still distinguishable) and
 * falls back to package.json's version for non-Vercel environments.
 */
export async function GET() {
  const version = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? pkg.version

  let db: 'connected' | 'unreachable' = 'unreachable'
  try {
    const { error } = await supabaseAdmin().from('profiles').select('id', { head: true, count: 'exact' }).limit(1)
    db = error ? 'unreachable' : 'connected'
  } catch {
    db = 'unreachable'
  }

  const ok = db === 'connected'
  return NextResponse.json({ ok, db, version }, { status: ok ? 200 : 503 })
}
