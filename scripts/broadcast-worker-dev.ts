/**
 * Local stand-in for the production broadcast-worker cron (T6).
 *
 *   npm run worker:dev
 *
 * In production, an external pinger (cron-job.org / GitHub Actions /
 * Hostinger cron — see README's "Background jobs" section) hits
 * POST /api/whatsapp/broadcast/worker roughly once a minute with an
 * `x-cron-secret` header matching CRON_SECRET. Locally there is no
 * such pinger, so queued/scheduled broadcasts would otherwise just
 * sit there forever — this script re-creates that trigger by POSTing
 * to the same endpoint on a fixed interval against your local dev
 * server.
 *
 * Requires `npm run dev` already running (this only drives the
 * worker endpoint, it doesn't start Next.js itself) and CRON_SECRET
 * set in .env.local (same value the route checks).
 */

import { loadEnvLocal } from './lib/meta-client';

loadEnvLocal();

const INTERVAL_MS = 15_000;
const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const workerUrl = `${siteUrl}/api/whatsapp/broadcast/worker`;
const cronSecret = process.env.CRON_SECRET || process.env.AUTOMATION_CRON_SECRET;

if (!cronSecret) {
  console.error('✗ CRON_SECRET (or AUTOMATION_CRON_SECRET) is not set in .env.local — the worker route will reject every request.');
  process.exit(1);
}

let stopped = false;
let inFlight = false;

async function tick(): Promise<void> {
  if (inFlight) return; // previous cycle still running — skip, don't pile up
  inFlight = true;
  const startedAt = new Date().toISOString();
  try {
    const res = await fetch(workerUrl, {
      method: 'POST',
      headers: { 'x-cron-secret': cronSecret as string },
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      console.error(`[${startedAt}] worker cycle failed: ${res.status}`, body);
    } else if (body && (body.sent || body.failed || body.retried || body.skipped)) {
      console.log(`[${startedAt}] cycle:`, body);
    }
    // Quiet when there's nothing to report (summary is all zeros) —
    // this runs every 15s and most ticks have nothing queued.
  } catch (e) {
    console.error(`[${startedAt}] could not reach ${workerUrl}:`, (e as Error).message);
  } finally {
    inFlight = false;
  }
}

console.log(`Broadcast worker (dev) — polling ${workerUrl} every ${INTERVAL_MS / 1000}s. Ctrl+C to stop.\n`);

const interval = setInterval(() => {
  if (!stopped) void tick();
}, INTERVAL_MS);
void tick();

function shutdown(): void {
  if (stopped) return;
  stopped = true;
  clearInterval(interval);
  console.log('\nStopping broadcast worker (dev)...');
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
