/**
 * P0 admin/client management Part E: Next.js's own instrumentation
 * hook (not Sentry-specific) — loads the right Sentry server/edge
 * config for whichever runtime this process actually is, and wires
 * onRequestError so a server-rendering/route-handler crash that
 * would otherwise only hit the PM2 log also reaches Sentry.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config')
  }
  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.edge.config')
  }
}

export const onRequestError = async (...args: Parameters<typeof import('@sentry/nextjs').captureRequestError>) => {
  const { captureRequestError } = await import('@sentry/nextjs')
  captureRequestError(...args)
}
