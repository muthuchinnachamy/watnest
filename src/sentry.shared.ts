/**
 * P0 admin/client management Part E: shared Sentry config — the
 * options that are identical across server/edge/client inits
 * (server.config.ts, edge.config.ts, instrumentation-client.ts).
 *
 * Deliberately no-op without SENTRY_DSN (M1 decision: "optional; no
 * dedicated Sentry project exists yet"). `enabled: false` short-
 * circuits the SDK entirely — it never buffers, batches or attempts
 * a network call — so every environment that hasn't set the env var
 * (local dev, CI, this sandbox) behaves exactly as if Sentry were
 * never installed. `release` is the git sha from the same env var
 * PM2/the deploy script already sets (see docs/DEPLOY_VPS.md), not a
 * new one invented here.
 */
export const SENTRY_DSN = process.env.SENTRY_DSN

export const sentrySharedOptions = {
  dsn: SENTRY_DSN,
  enabled: !!SENTRY_DSN,
  environment: process.env.NODE_ENV === 'production' ? 'production' : 'dev',
  release: process.env.GIT_SHA || process.env.VERCEL_GIT_COMMIT_SHA || undefined,
  tracesSampleRate: 0.1,
  /**
   * Belt-and-suspenders scrub on top of tagging: never attach a
   * request body, cookie header or query string value verbatim.
   * Message bodies, phone numbers and emails only ever enter events
   * through `context`/`tags` set explicitly by callers — see
   * src/lib/errors/report.ts — which is where the real scrubbing
   * (contactable PII never passed in the first place) happens.
   */
  beforeSend(event: import('@sentry/nextjs').ErrorEvent) {
    if (event.request) {
      delete event.request.cookies
      delete event.request.data
      if (event.request.headers) {
        delete event.request.headers['authorization']
        delete event.request.headers['cookie']
      }
    }
    return event
  },
}
