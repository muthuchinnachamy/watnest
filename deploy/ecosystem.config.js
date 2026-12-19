/**
 * PM2 process list for a self-hosted VPS deploy (docs/DEPLOY_VPS.md).
 * On Vercel, skip this file entirely — the app runs as Vercel
 * functions and the broadcast worker runs via pg_cron instead (see
 * that comment on watnest-broadcast-worker in supabase/bootstrap.md
 * step 5c); running both here and pg_cron against the same deploy
 * would double-process the same queue.
 *
 * Two processes:
 *  - watnest-app: the Next.js server itself, listening on
 *    127.0.0.1:3100 only (nginx terminates TLS and proxies to it —
 *    deploy/nginx-watnest.homebutton.tech.conf).
 *  - watnest-worker: the broadcast-queue poller (scripts/broadcast-worker.ts),
 *    a separate long-lived process since draining the queue has
 *    nothing to do with serving HTTP requests.
 *
 * Usage (from the repo root, after `npm ci && npm run build`):
 *   pm2 start deploy/ecosystem.config.js
 *   pm2 save        # survive a reboot, with pm2 startup configured once
 *   pm2 logs watnest-app
 *   pm2 logs watnest-worker
 */
module.exports = {
  apps: [
    {
      name: 'watnest-app',
      script: 'npx',
      args: 'next start -p 3100',
      cwd: __dirname + '/..',
      env: {
        NODE_ENV: 'production',
        PORT: '3100',
      },
      autorestart: true,
      max_restarts: 10,
      restart_delay: 5000,
    },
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
