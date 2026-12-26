/**
 * P0 admin/client management Part E: client-side Sentry init. Loaded
 * automatically by Next.js (App Router instrumentation-client
 * convention) — no manual import needed from layout.tsx.
 */
import * as Sentry from '@sentry/nextjs'
import { sentrySharedOptions } from './sentry.shared'

Sentry.init(sentrySharedOptions)
