# Watnest — WhatsApp CRM for small Indian shops

> WhatsApp CRM for small Indian shops (dress, grocery, restaurant) —
> shared inbox, contacts, sales pipelines, broadcasts, product
> catalog, and no-code automations. By Home Button Technologies.

[![Deploy on Hostinger](https://img.shields.io/badge/Deploy_on-Hostinger-673DE6?style=for-the-badge&logo=hostinger&logoColor=white)](https://www.hostinger.com/web-apps-hosting)

[![License: MIT](https://img.shields.io/badge/License-MIT-violet.svg)](./LICENSE)
[![CI](https://github.com/muthuchinnachamy/watnest/actions/workflows/ci.yml/badge.svg)](https://github.com/muthuchinnachamy/watnest/actions/workflows/ci.yml)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-black?logo=nextdotjs)](https://nextjs.org)
[![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20Auth-3ecf8e?logo=supabase)](https://supabase.com)

The marketing site and self-host docs live in a separate repo:
[ArnasDon/wacrm-site](https://github.com/ArnasDon/wacrm-site)
([wacrm.tech](https://wacrm.tech)). This repo is the product —
clone or fork it to run your own CRM.

## What you get out of the box

- **Shared inbox** on the official WhatsApp Business API — multiple
  agents working one number, per-conversation assignment, status, and
  notes.
- **Contacts + tags + custom fields**, CSV import, deduplication.
- **Sales pipelines** (Kanban) with deals linked to conversations.
- **Broadcasts** with Meta-approved templates, delivery + read
  tracking, per-recipient variable substitution.
- **No-code automations** — triggers on inbound messages, new
  contacts, keywords, or schedule; conditional branches, waits,
  tags, webhooks. Visual builder.
- **Real-time dashboard** — response times, daily volume, pipeline
  value, cross-module activity feed.
- **Account management** — email, password, avatar, global sign-out.

## Why fork this?

This is a **template**, not a product. Forking means you get:

- **Full ownership** — your code, your Supabase project, your domain,
  your data. No SaaS lock-in, no seat pricing, no trust dance.
- **Full customisation** — add the fields your team needs, remove the
  modules you don't, redesign anything. The stack is boring on
  purpose (Next.js + Supabase + Tailwind) so the learning curve is
  short.
- **Zero ops to start** — Hostinger Managed Node.js deploys a fork in
  a few clicks. No Docker, no Kubernetes, no infra team needed.
- **Real security primitives** — token encryption (AES-256-GCM), RLS
  on every table, HMAC-verified webhooks, CSP, rate limiting, CI
  typecheck/build on every PR.

Not a framework. Not an SDK. A concrete, working CRM you can stand up
in an afternoon and make yours.

## Quick start

```bash
# Fork on GitHub first: https://github.com/ArnasDon/wacrm → Fork
git clone https://github.com/<your-username>/wacrm.git
cd wacrm
npm install
cp .env.local.example .env.local   # fill in Supabase + Meta creds
npm run dev
```

Open <http://localhost:3000>. You'll be redirected to `/login` (or
`/dashboard` if already signed in).

## Documentation

Full self-host documentation — Supabase migrations, WhatsApp Business
API config, and production deploy — lives at
**[wacrm.tech/docs](https://wacrm.tech/docs)**
(source: [ArnasDon/wacrm-site](https://github.com/ArnasDon/wacrm-site)).

Key pages:
- [Getting started](https://wacrm.tech/docs/getting-started)
- [Supabase setup](https://wacrm.tech/docs/supabase-setup)
- [WhatsApp setup](https://wacrm.tech/docs/whatsapp-setup)
- [Environment variables](https://wacrm.tech/docs/environment-variables)
- [Deploy on Hostinger](https://wacrm.tech/docs/deployment-hostinger)
- [Architecture](https://wacrm.tech/docs/architecture)
- [Troubleshooting](https://wacrm.tech/docs/troubleshooting)

## Background jobs (cron)

Five endpoints need to be hit on a schedule by something outside the
app — this repo doesn't run its own scheduler. All five share one
secret (`CRON_SECRET` — see `.env.local.example`) sent as the
`x-cron-secret` header, checked with a constant-time comparison.

Each one also has a canonical `POST /api/cron/<job>` path (e.g.
`/api/cron/automations`) — same auth, same behavior, same handler
function under the hood. The legacy paths below (some `GET`) are kept
only as aliases for anything already pointed at them; point anything
new at `/api/cron/<job>` instead, which is what
`supabase/bootstrap.md`'s pg_cron setup schedules.

| Endpoint | Method | Suggested interval | What it does |
|---|---|---|---|
| `/api/whatsapp/broadcast/worker` (alias: `/api/cron/broadcast-worker`) | `POST` | every 1 minute | Drains queued broadcast recipients at a throttled rate, with retry/backoff. Required if you send any broadcast. |
| `/api/automations/cron` (alias: `/api/cron/automations`) | `GET` / `POST` | every 1-5 minutes | Resumes automations paused on a Wait step. Required if any automation uses Wait. |
| `/api/flows/cron` (alias: `/api/cron/flows`) | `GET` / `POST` | every 5-60 minutes | Times out abandoned Flow runs. Required if you use Flows with a timeout fallback. |
| `/api/reports/cron` (alias: `/api/cron/reports`) | `GET` / `POST` | daily | Sends the monthly/weekly results summary — gated inside the route (1st of month / Monday, IST), not by this schedule. |
| `/api/cron/coupon-expiry` | `POST` | daily | Marks expired, unredeemed welcome coupons (`contact_coupons.expired_marked_at`). |

**Local development**: there's no cron pinger on your machine either, so
queued/scheduled broadcasts just sit there until something hits the
worker. Run `npm run worker:dev` alongside `npm run dev` — it POSTs
`/api/whatsapp/broadcast/worker` every 15 seconds with the
`x-cron-secret` header, using `CRON_SECRET` from `.env.local`, until
you Ctrl+C it. Set a `CRON_SECRET` in `.env.local` first (any string —
it only needs to match between the script and the route).

Pick any one of these to trigger them — they're plain HTTP endpoints,
so anything that can make a scheduled request works:

**cron-job.org** (free, no infra of your own):
1. Create a job per endpoint, pointed at
   `https://your-domain.com/api/whatsapp/broadcast/worker` (etc.).
2. Set the method (`POST` for the worker, `GET` for the other two).
3. Add header `x-cron-secret: <your CRON_SECRET>`.
4. Set the interval from the table above.

**GitHub Actions** (if your code already lives on GitHub), one
workflow per endpoint, e.g. `.github/workflows/broadcast-worker.yml`:
```yaml
on:
  schedule:
    - cron: '* * * * *'
jobs:
  run:
    runs-on: ubuntu-latest
    steps:
      - run: |
          curl -sf -X POST https://your-domain.com/api/whatsapp/broadcast/worker \
            -H "x-cron-secret: ${{ secrets.CRON_SECRET }}"
```

**Hostinger cron** (if self-hosting on a Hostinger VPS/Managed
Node.js plan): add a cron job in hPanel → Advanced → Cron Jobs
running `curl` the same way, on the same schedule.

## Stack

- **App** — Next.js 16 (App Router), React 19, TypeScript, Tailwind v4.
- **Data** — Supabase (Postgres + Auth + Storage + RLS).
- **WhatsApp** — Meta Cloud API (official WhatsApp Business API).

### Running the local Supabase stack (optional)

Only needed for `supabase start` / `supabase db reset` (local migration
testing) — day-to-day `npm run dev` talks to the hosted project in
`.env.local` instead. The Supabase CLI is pinned to `2.122.1` in
`package.json` because every newer CLI's default `supabase/realtime`
image fails to start (`unable to find user nobody`). That pinned
version in turn asks for a `supabase/postgrest` image tag Supabase has
since removed upstream. Run this once per machine before `supabase
start` to work around it (safe to re-run, local Docker tags only):

```bash
./scripts/fix-local-supabase-images.sh
```

## Contributing

This is a template, not a collaborative product — the expected flow is
fork → customise → deploy, **not** upstream contribution. Bug reports
and security issues are welcome; feature PRs often belong in your fork
rather than here. Details in
[`CONTRIBUTING.md`](./CONTRIBUTING.md) and
[`.github/SECURITY.md`](./.github/SECURITY.md).

## License

[MIT](./LICENSE). Fork it, brand it, host it.
