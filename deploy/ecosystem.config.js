/**
 * PM2 process list for production. Only the broadcast worker runs
 * under PM2 — the Next.js app itself is deployed however the host
 * normally runs it (Vercel, or `npm run build && npm run start` on a
 * Hostinger/VPS-style box), and every other scheduled job (reports,
 * automations, flows, coupon-expiry) is driven by pg_cron + pg_net
 * (supabase/migrations/045), not PM2.
 *
 * Usage (from the repo root):
 *   pm2 start deploy/ecosystem.config.js
 *   pm2 save        # survive a reboot, with pm2 startup configured once
 *   pm2 logs watnest-worker
 */
module.exports = {
  apps: [
    {
      name: 'watnest-worker',
      script: 'npx',
      args: 'tsx scripts/broadcast-worker.ts',
      cwd: __dirname + '/..',
      env: {
        NODE_ENV: 'production',
      },
      autorestart: true,
      max_restarts: 10,
      restart_delay: 5000,
    },
  ],
};
