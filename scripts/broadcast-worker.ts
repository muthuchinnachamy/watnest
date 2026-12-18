/**
 * Production broadcast-worker poller — the PM2-managed ("watnest-worker",
 * deploy/ecosystem.config.js) equivalent of broadcast-worker-dev.ts.
 * A persistent process polling roughly once a minute is a better fit
 * for the worker specifically than relying on pg_cron/an external
 * pinger (supabase/migrations/045 schedules every other job that
 * way) — it needs tighter, more predictable timing than a 1-minute-
 * granularity DB cron job reliably gives, and keeps broadcast sends
 * off Postgres entirely.
 *
 * Requires CRON_SECRET and NEXT_PUBLIC_SITE_URL set in the process
 * environment (the hosting platform's own env vars in production —
 * unlike the dev script, this does NOT load .env.local).
 *
 * Run under PM2: pm2 start deploy/ecosystem.config.js
 */

const INTERVAL_MS = 60_000;
const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/+$/, '');
const workerUrl = `${siteUrl}/api/cron/broadcast-worker`;
const cronSecret = process.env.CRON_SECRET || process.env.AUTOMATION_CRON_SECRET;

if (!siteUrl) {
  console.error('✗ NEXT_PUBLIC_SITE_URL is not set — cannot reach the broadcast worker endpoint.');
  process.exit(1);
}
if (!cronSecret) {
  console.error('✗ CRON_SECRET (or AUTOMATION_CRON_SECRET) is not set — the worker route will reject every request.');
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
  } catch (e) {
    console.error(`[${startedAt}] could not reach ${workerUrl}:`, (e as Error).message);
  } finally {
    inFlight = false;
  }
}

console.log(`Broadcast worker — polling ${workerUrl} every ${INTERVAL_MS / 1000}s. Ctrl+C to stop.\n`);

const interval = setInterval(() => {
  if (!stopped) void tick();
}, INTERVAL_MS);
void tick();

function shutdown(): void {
  if (stopped) return;
  stopped = true;
  clearInterval(interval);
  console.log('\nStopping broadcast worker...');
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
