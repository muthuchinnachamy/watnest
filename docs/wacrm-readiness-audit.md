# WACRM Readiness Audit

**Scope:** read-only architecture and gap audit against the HomeButton Technologies multi-tenant WhatsApp automation SaaS vision, with a dress-shop pilot in 2–3 weeks as the immediate target.
**Repo audited:** `MicroSaas_products/WACRM/wacrm` (package `wacrm` v0.2.0, upstream `ArnasDon/wacrm`).
**Method:** direct file reads of migrations, API routes, and core lib code, cross-checked with repo-wide greps; every finding below cites `file:line`.

---

## 1. Executive summary

**Readiness score: 4/10** for the stated multi-tenant WhatsApp-SaaS vision. As a single-tenant WhatsApp CRM *template*, the engineering quality is genuinely high — official Cloud API only (no scraping risk), HMAC-verified webhooks, AES-256-GCM token encryption, a real trigger→condition→action automation engine, a graph-based conversational Flows engine, 162 passing tests, and a working CI pipeline. But the product was built as a **fork-and-self-host template for one shop per deployment**, not a multi-tenant SaaS, and several of the pilot's explicit requirements have zero code today.

**Top 5 gaps**
1. **No Coexistence support** (B1–B3): no Embedded Signup, no history sync, no `smb_message_echoes` handling. Current flow assumes a dedicated Cloud API number with manually pasted tokens — incompatible with "shop keeps its existing WhatsApp Business App number."
2. **No consent/opt-in data model** (C3) and **no STOP handling** (C4): `contacts` has no opt-in status, timestamp, source, or consent-text columns at all.
3. **No claim-offer pipeline** (D5): template messages can't even carry buttons (`sendTemplateMessage` has no buttons component), and there's no `offer_code`/`claim` table.
4. **No multi-tenancy** (A1–A4): isolation is per-Supabase-Auth-user, not per-tenant; no tenant entity, no industry-pack config layer, no ops console. Harmless for a single pilot shop, blocking for the multi-shop SaaS.
5. **No push reporting** (G1) or SMS/outbox/owner-bot/POS hooks (F/H/I): all dashboard data is pull-only; a weekly owner digest requires new code end-to-end.

**Top 3 risks**
1. **Policy/ban risk**: building broadcast sends before opt-in enforcement and Coexistence exist risks Meta policy violations on a Tech-Provider-managed number.
2. **Unthrottled synchronous broadcast fan-out** (`src/app/api/whatsapp/broadcast/route.ts:132-195`): a plain `for` loop with no per-second throttle, no queue, no retry/backoff/DLQ — will time out on larger lists and can't respect Coexistence's 20 msg/s cap.
3. **`npm audit`: 2 critical / 15+ high advisories** (likely dev-tooling transitive deps, needs confirmation) plus an in-memory-only rate limiter and best-effort (non-`FOR UPDATE`) cron lock that silently break under any horizontal scaling.

**Go/no-go for a 3-week dress-shop pilot: Conditional go.**
- If the pilot uses a **dedicated Cloud API number** (not true Coexistence with the owner's existing WhatsApp Business App), launching in 2–3 weeks is realistic: the hard requirements (consent field + STOP keyword handling, opt-in-only broadcast guard, claim-button send + tracking, weekly digest) are additive, well-scoped, and build on solid existing plumbing (broadcast delivery tracking is already excellent).
- If **true Coexistence is a hard requirement**, this is a **no-go within 3 weeks** — Embedded Signup, Meta Tech Provider review, and history-sync/echo handling are a multi-week project on their own, independent of this repo's current state.

---

## 2. Current architecture

**Stack:** Next.js 16 (App Router) + React 19 + TypeScript, Tailwind v4, Supabase (Postgres + Auth + Storage + Realtime + RLS), Vitest, ESLint/Prettier, GitHub Actions CI. No Docker/Kubernetes; designed for a single Hostinger/Vercel-style Node instance (`package.json:1-79`, `README.md:85-89`).

**Folder map** (`src/`):
```
app/
  (auth)/            login, signup, forgot-password
  (dashboard)/        dashboard, inbox, contacts, pipelines, broadcasts,
                       automations, flows, settings
  api/
    whatsapp/          config, send, broadcast, webhook, media/[id],
                       react, templates/sync
    automations/       CRUD, cron (wait-step resume), engine (manual trigger)
    flows/             CRUD, activate, runs, cron (timeout sweep), templates
components/           automations, broadcasts, contacts, dashboard, flows,
                       inbox, layout, pipelines, settings, ui (shadcn)
lib/
  whatsapp/            meta-api.ts, encryption.ts, phone-utils.ts,
                       webhook-signature.ts
  automations/          engine.ts, admin-client.ts, meta-send.ts, validate.ts
  flows/                engine.ts, admin-client.ts, meta-send.ts, validate.ts,
                       fallback.ts, templates.ts
  dashboard/            queries.ts, date-utils.ts, types.ts
  rate-limit.ts, utils.ts
middleware.ts           route-level auth gate
```

**Data model** (12 sequential, idempotent migrations in `supabase/migrations/`; every table has RLS enabled and scoped by `auth.uid() = user_id` or a join back to it):

| Entity | Key relations | Notes |
|---|---|---|
| `profiles` | 1:1 `auth.users` | `role` column exists but unenforced (`001_initial_schema.sql:19`) |
| `contacts` | belongs to `profiles`/user | no consent/source columns |
| `tags`, `contact_tags`, `custom_fields`, `contact_custom_values`, `contact_notes` | contact-scoped | generic key-value escape hatch, no first-class birthday/last-purchase fields |
| `conversations`, `messages`, `message_reactions` | contact→conversation→messages | realtime-enabled; reply-threading + reactions added in migration 009 |
| `whatsapp_config` | 1:1 per user | `UNIQUE(user_id)` — one WABA per account |
| `message_templates` | per user | `buttons JSONB` column exists but unused by the send path and unauthored in the UI |
| `pipelines`, `pipeline_stages`, `deals` | Kanban CRM | `assigned_to` added in migration 002 |
| `broadcasts`, `broadcast_recipients` | campaign → per-recipient status | delivery rollup via DB trigger (migration 003/005) — the best-engineered part of the schema |
| `automations`, `automation_steps`, `automation_logs`, `automation_pending_executions` | generic trigger/condition/action tree | migration 006/007 |
| `flows`, `flow_nodes`, `flow_runs`, `flow_run_events` | graph-based conversational bot | migration 010 — most sophisticated subsystem in the repo |

**ASCII diagram**
```
 Meta WhatsApp Cloud API
   │  (webhook: HMAC-verified, async ack)      ▲ (REST send)
   ▼                                           │
 /api/whatsapp/webhook ──┬──► automations engine (trigger/condition/action)
                         ├──► flows engine (graph chatbot, per-contact state)
                         └──► messages / conversations / broadcast_recipients
                                        │
 Next.js dashboard (App Router, RSC) ◄──┴── Supabase Postgres (RLS, user_id-scoped)
   inbox / contacts / pipelines / broadcasts / automations / flows / settings
                                        │
                              Supabase Auth (1 login = 1 "tenant")
```
There is no tenant layer above "Supabase Auth user," no ops console, no SMS/outbox, no owner-bot number, no POS.

**Integration points:** Meta Graph API `v21.0` only (`src/lib/whatsapp/meta-api.ts:12-13`) — confirmed official Cloud API, no `whatsapp-web.js`/Baileys/QR-session dependency anywhere in `package.json`.

---

## 3. Capability matrix

Status legend: ✅ Ready · 🟡 Partial · ❌ Missing · ⚠️ Exists but risky

| ID | Requirement | Status | Evidence | Gap | Effort | Pilot-critical |
|---|---|---|---|---|---|---|
| A1 | Tenant entity + enforced isolation | ❌ | `supabase/migrations/001_initial_schema.sql:38,52` — every table scoped by `user_id = auth.uid()`, no `tenants` table | No tenant concept; one login = one shop, staff can't share one shop's data | L | No |
| A2 | Users/roles per tenant | 🟡 | `profiles.role` (`001_initial_schema.sql:19`), never read for authorization (`src/hooks/use-auth.tsx:19,79`) | Decorative column only; no Owner/Staff/Cashier/Admin enforcement | M | No |
| A3 | Layered config (platform→industry pack→tenant→flags) | ❌ | Searched for `industry_pack`, `feature_flag`, `tenant_config` — no hits | Entirely absent | L | No |
| A4 | Ops/admin console for HomeButton staff | ❌ | Searched `admin`, `ops_console`, `super_admin` — only unrelated matches (service-role DB comments) | Entirely absent | L | No |
| B1 | Embedded Signup (Tech Provider) | ❌ | `src/components/settings/whatsapp-config.tsx:343-410` is a manual paste-in-Phone-Number-ID/token form; no Facebook JS SDK, no `config_id`/`sessionInfoVersion` | Entire onboarding flow missing | L | **Yes** (if Coexistence required) |
| B2 | Server token exchange, encrypted storage, `subscribed_apps` | 🟡 | Encrypted storage ✅ (`src/lib/whatsapp/encryption.ts:37-48`); but token is pasted by the user, not exchanged via code, and no `POST /{waba_id}/subscribed_apps` call found | No code-exchange flow; app-subscription step missing | M | Yes |
| B3 | Coexistence (history sync, `smb_message_echoes`, disconnect detection) | ❌ | Searched webhook types/handlers (`src/app/api/whatsapp/webhook/route.ts:23-74`) — no `smb_message_echoes` field, no history-sync trigger, no 14-day inactivity check | Entirely absent | L | **Yes** (if Coexistence required) |
| B4 | Webhook verify/HMAC/async/idempotency/status handling | ✅ | GET challenge (`webhook/route.ts:77-156`), HMAC (`:165-171`, `src/lib/whatsapp/webhook-signature.ts`), async ack (`:181-186`), forward-only status ladder (`:245-276`) | Inbound **message** dedup by `message_id` not checked before insert (only status updates are idempotent) — Meta webhook retries could duplicate inbound messages | S | Yes (small fix) |
| B5 | Sending: text/template/interactive/media | ✅ | `src/lib/whatsapp/meta-api.ts:86-559` — text, template, reactions, interactive buttons/lists, media proxy all implemented with Meta's limits validated client-side | Template sends have no **media header** or **button** component (see D1/D5) | S–M | Yes |
| B6 | Template management via API (create/list/sync/category/language) | 🟡 | Pull-sync only: `src/app/api/whatsapp/templates/sync/route.ts:86-253` pulls Meta→local by (user,name,language); no push/create-via-API | Can't author+submit templates from WACRM; must use Meta's WhatsApp Manager | S | No |
| B7 | WhatsApp Flows (forms for opt-in/birthday/booking) | ❌ | "Flows" in this repo = internal conversational chatbot engine (`supabase/migrations/010_flows.sql`), **not** Meta's WhatsApp Flows JSON-form product; no `flows_action` message type anywhere | Confusing naming aside, Meta Flows forms are not implemented | M | No |
| B8 | Throughput control (rate limit, retry/backoff, DLQ) | ❌ | `src/app/api/whatsapp/broadcast/route.ts:132-195` — plain sequential loop, no per-second throttle, no backoff, no dead-letter table | Will violate Coexistence's 20msg/s cap and time out on large lists | M | **Yes** |
| B9 | Health monitoring (quality rating, tier, rejections, alerts) | 🟡 | `verifyPhoneNumber` fetches `quality_rating` (`meta-api.ts:54-66`) and surfaces it in the config health check, but nothing alerts on degradation or template rejection | Passive display only, no alerting | S | No |
| B10 | Official vs unofficial API | ✅ | `package.json` dependencies list — no `whatsapp-web.js`/Baileys/puppeteer; Graph API v21.0 only | None — confirmed low ban-risk on this axis | — | — |
| C1 | Phone normalization/dedupe/merge | 🟡 | `src/lib/whatsapp/phone-utils.ts:15-33` strips non-digits + last-8-digit match; `contacts.phone` is plain `TEXT`, no E.164 enforcement, no merge UI | No stored E.164 format, no duplicate-merge flow | S/M | Yes (format) |
| C2 | CSV/VCF import with source tagging | 🟡 | `src/components/contacts/import-modal.tsx:30-78,120-164` — CSV only, inserts raw rows, no `source` column exists | No VCF, no source tag, no dedupe-on-import | M | Yes |
| C3 | Consent fields (status/timestamp/source/text) | ❌ | `src/types/index.ts:19-29`, `001_initial_schema.sql:36-46` — no opt-in columns anywhere | Entirely absent — blocks the pilot's core legal requirement | M | **Yes** |
| C4 | STOP/unsubscribe (en+ta) | ❌ | No keyword interception before automation dispatch in webhook; only a manual, per-account `keyword_match` automation exists | No built-in opt-out handler | M | **Yes** |
| C5 | Tags/segments/birthday/last-purchase/interests | 🟡 | Tags ✅; segments are ad-hoc inline filters in broadcast Step 2 (`step2-select-audience.tsx:18-33`), not saved/reusable; birthday/last-purchase would need generic `custom_fields` | No saved segments, no first-class date fields for E2 triggers | S | No |
| C6 | Export/delete per contact (DPDP) | 🟡 | Delete ✅ (`src/app/(dashboard)/contacts/page.tsx:183-202`); no export function found anywhere | No export endpoint | S | No |
| D1 | Campaign entity (template+vars+media+segment+schedule) | 🟡 | `broadcasts` table has all columns (`001_initial_schema.sql:294-316`); personalization UI works (`step3-personalize.tsx:17-30`); **no media-header step in the wizard**, `sendTemplateMessage` never builds a header component; `scheduled_at` has no date-picker UI | Media broadcast (the pilot's explicit ask) and scheduling UI both missing despite DB readiness | S–M | **Yes** |
| D2 | Opt-in-only guard + frequency cap | ❌ | `step2-select-audience.tsx:18-33` audience types have nothing to do with consent (because C3 doesn't exist); `broadcast/route.ts` sends to every passed recipient | Depends on C3 first; no per-contact weekly cap | M | **Yes** |
| D3 | Cost estimate / wallet / daily cap | ❌ | `step4-schedule-send.tsx:126-136` shows only a reach count, no currency math; no wallet/ledger table anywhere | Entirely absent | L | No (pilot can run without billing) |
| D4 | Per-message delivery tracking → campaign rollup | ✅ | `broadcast_recipients` + `whatsapp_message_id` unique index (`003_broadcast_recipient_wamid.sql:26-32`), webhook mirrors Meta statuses with a forward-only guard (`webhook/route.ts:245-330`), DB trigger recomputes aggregate counts | None — this is production-quality | — | — |
| D5 | Claim-offer button → claim record → offer code → redemption | ❌ | No buttons editor in `template-manager.tsx`, no buttons component in `sendTemplateMessage`, no `offer_code`/`claim` table in any of 12 migrations | Zero coverage of the pilot's signature feature | L | **Yes** |
| E1 | Generic trigger/condition/action model as data | ✅ | `automation_steps` tree (`006_automations.sql:53-78`), `src/lib/automations/engine.ts:185-295` recursive executor | None | — | — |
| E2 | Trigger types (event/schedule/date-field) | 🟡 | Event + keyword triggers solid (`engine.ts:477-488`); `time_of_day` condition exists (`:516-530`); no cron/date-field (birthday, last_order+N) trigger type found | Schedule- and date-offset-based triggers not implemented | M | No |
| E3 | Actions (send template, tag, notify owner, webhook) | ✅ | `engine.ts:297-449` — send_message, send_template, add/remove_tag, assign_conversation, update_contact_field, create_deal, send_webhook, close_conversation | No explicit "notify owner" action, but send_webhook covers it generically | — | — |
| E4 | Scheduler/worker that survives restarts, run logs, per-tenant enable/disable | 🟡 | State lives in DB (`automation_pending_executions`, survives restarts) ✅; `automation_logs` ✅; `is_active` per automation ✅; but the cron trigger itself is an **external-pinger-dependent** HTTP endpoint (`src/app/api/automations/cron/route.ts:1-26`) with no built-in scheduler (no `vercel.json` cron found) | Self-hoster must wire their own external cron caller | S | No |
| F1–F6 | Owner bot (central number, session FSM, command parsing, confirm+PIN, shared core) | ❌ | Searched `owner_session`, "owner bot", "central number" — zero hits; `whatsapp_config` is `UNIQUE(user_id)`, one number per account | 100% unbuilt | L (all) | No |
| G1 | Weekly/daily owner digest | 🟡 | Dashboard aggregation queries exist and are reusable (`src/lib/dashboard/queries.ts:32-100,172-264`); **no push mechanism** — no cron job assembling/sending a digest | Pull-only dashboard; no send path | M | **Yes** |
| G2 | Staff-response watchdog | ❌ | Searched "watchdog", "unanswered", "sla" — no real hits; response-time query is historical/chart-only, never threshold-evaluated | No alerting | S–M | No |
| H1 | Unified outbox abstraction | ❌ | Searched "outbox" — zero hits; sends are direct synchronous calls into Meta's API from UI/automation/flow code | No queue layer; every future channel requires retrofitting | L | No |
| H2 | Channel router (WhatsApp→SMS fallback) | ❌ | Only one channel exists | Blocked on H1 | L | No |
| H3 | SMS provider adapter + DLT fields | ❌ | Searched "sms", "msg91", "fast2sms", "gupshup", "dlt" — zero hits, no SMS dependency in `package.json` | Entirely absent | L | No |
| H4 | PDF bill generation + public token page + opt-in link | ❌ | No PDF library in `package.json`; searched "bill"/"invoice" — no hits | Entirely absent | M–L | No |
| I1 | Shared Customer/Contact model for POS+WhatsApp | ✅ | `contacts` already referenced by conversations/deals/broadcast_recipients/automation_logs/flow_runs | Scoped by `user_id`, not a POS-usable tenant id (see A1) | — | No |
| I2 | Append-only bills/stock ledger/device series/offline sync feasibility | 🟡 | No such tables exist, but the codebase already uses the right *pattern* elsewhere — `messages`, `flow_run_events` (`010_flows.sql:216-245`), `automation_logs` are append-only/event-style | Net-new schema, but low design risk given existing idiom | L | No |
| I3 | Monorepo / shared business-logic package | ❌ | No `workspaces` in `package.json`; no `packages/`/`apps/` dirs | Single Next.js app; `src/lib/` is plain TS and reasonably decoupled, which eases a future extraction | M | No |
| I4 | Device licensing/activation | ❌ | Searched "licens", "activation" — only the MIT license badge | Entirely absent | M | No |
| J1 | Security: secrets, encryption, validation, auth, CORS, rate limiting | 🟡 | Secrets hygiene ✅ (`.gitignore` covers `.env*`); encryption ✅ (AES-256-GCM, no fallback key); **no schema validation library** (no zod/yup in app code); auth covered via inline checks on routes middleware misses (`automations/*`, `flows/*`) but each route self-checks; CSP is `Report-Only` (`next.config.ts:9`); rate limiting covers only `send`/`react`/`broadcast`, not `automations/flows` CRUD or the webhook GET; cron-secret comparison inconsistent — `automations/cron` uses `!==`, `flows/cron` uses `timingSafeEqual` | See risk list §7 | S–M | Yes (secrets/encryption already fine; fix the inconsistency) |
| J2 | Observability | ❌ | No Sentry/Bugsnag/structured logger in `package.json`; 115 raw `console.*` calls; no request/tenant tracing | Blind in production beyond host stdout | M | No |
| J3 | Tests + CI | ✅ | 162/162 passing (11 test files); `.github/workflows/ci.yml:16-46` runs lint→typecheck→test→build | Webhook handler body and automations engine have no direct test coverage (only their validators/signature helpers do) | M | No |
| J4 | Deployment: environments/migrations/backups/scaling | 🟡 | Migrations are sequential + idempotent, no rollback scripts; no staging config; backups rely entirely on Supabase platform; in-memory rate limiter + best-effort cron lock assume one instance | Fine for one pilot VPS; breaks silently on horizontal scale | M | No |
| J5 | Code quality: hotspots, deps, audit, dead code | 🟡 | 7 files >500 lines (`flow-builder.tsx` 2140, `automation-builder.tsx` 1176); `npm outdated` shows routine drift; `npm audit` → 35 vulns (2 critical/16 high/16 moderate/1 low), likely dev-only transitive (`vite`/`zod` via `shadcn` tooling) but **unverified**; 0 TODO/FIXME markers | Verify audit findings are non-runtime before dismissing | S | No |

---

## 4. Pilot critical path

Ordered for a single dress shop, 2–3 weeks, assuming **a dedicated Cloud API number** (not true Coexistence — see §1 go/no-go).

| # | Task | Depends on | Effort |
|---|---|---|---|
| 1 | Add consent columns to `contacts` (`opt_in_status`, `opted_in_at`, `consent_source`, `consent_text`) + migration | — | S |
| 2 | Build opt-in capture surfaces: QR/link landing page + broadcast-YES reply handler writing to the new columns | 1 | S |
| 3 | Add STOP/unsubscribe keyword interception in the webhook (en + ta) that flips `opt_in_status` before any automation/flow dispatch | 1 | S |
| 4 | Gate `broadcast/route.ts` and the broadcast wizard's audience step to `opt_in_status = 'yes'` only; add a per-contact weekly frequency cap check | 1, 2, 3 | M |
| 5 | Add media-header support to `sendTemplateMessage` (image header component) and wire a media-upload step into the broadcast wizard | — | S–M |
| 6 | Add buttons support to template authoring (`template-manager.tsx`) and to `sendTemplateMessage`; create `offer_code`/`claim` tables; wire webhook button-tap → claim record; add a staff "mark redeemed" action | 5 | L |
| 7 | Fix inbound-message webhook idempotency (dedupe by Meta `message_id` before insert) | — | S |
| 8 | Add basic per-second throttling to the broadcast send loop (even a fixed delay to stay under 20 msg/s) | — | S |
| 9 | Build the weekly digest: a query assembling opt-ins/sent/read/claims/redemptions/unanswered-chats, rendered and sent via a template message on a cron schedule (reuse `automations/cron` pattern) | 1–6 | M |
| 10 | Wire an external cron pinger (the app has no built-in scheduler) for both the existing automation/flow cron endpoints and the new digest job | 9 | S |
| 11 | Pilot dry-run: connect the shop's Cloud API number, send a real opted-in broadcast with image + claim button, confirm claim tracking and the digest fire correctly | 1–10 | — |

If true Coexistence is non-negotiable for this pilot, insert Embedded Signup (B1), token exchange + `subscribed_apps` subscription (B2), and history-sync/`smb_message_echoes` handling (B3) **before** task 1 — each is L effort and gated by Meta's Tech Provider review, which is outside engineering's control.

---

## 5. Target architecture changes

To support industry packs, the automation engine, the owner bot, the unified outbox, and POS later **without forking code per client**:

- **Introduce a `tenants` table and thread `tenant_id` through every existing table**, replacing direct `user_id` scoping with `tenant_id` + a `tenant_users` membership table (so Owner/Staff/Cashier share one tenant's data instead of each needing a separate login). This is the single highest-leverage change — nearly every other gap (A2, F2, G1 per-tenant digest, I1 for a shared POS tenant) assumes it exists.
- **Add a config layer**: `industry_packs` (versioned JSON: default templates, tags, automations, KPIs) + `tenant_config` (per-tenant overrides) + a `feature_flags` table or column, read by a small config-resolution service that merges platform defaults → industry pack → tenant override → flags. Automations/flows/templates should be seedable from a pack rather than hand-built per client.
- **Replace direct Meta API calls with an outbox**: a single `outbox` table (channel, payload, status, attempts, cost) with a dispatcher worker; route all current call sites (`send`, `broadcast`, `automations/meta-send.ts`, `flows/meta-send.ts`) through `enqueue()` instead of calling `meta-api.ts` directly. This single change also fixes B8 (throttling/retry/DLQ becomes a property of the dispatcher, not every call site) and is the prerequisite for H2/H3 (SMS fallback).
- **Move the in-memory rate limiter and cron locking to Redis/Upstash** once more than one shop or one instance is in play — the current implementation explicitly documents this limitation (`src/lib/rate-limit.ts:1-21`).
- **Introduce a `core-service` layer** (plain TS functions callable from API routes, the owner bot, and future POS/mobile clients alike) so business logic isn't duplicated between the dashboard UI and the eventual owner-bot command handlers (F6).
- **Add an ops console** (`/admin` route gated by a `platform_admin` role) for HomeButton staff: tenant onboarding, health dashboards (B9 alerting surfaces here), template moderation.
- For POS: given the existing append-only idiom (`messages`, `flow_run_events`, `automation_logs`), extend the same pattern to `stock_movements` and `bill_lines` rather than mutable-quantity tables — this matches how the team already builds audit trails here.

---

## 6. Proposed data model additions

```sql
-- Multi-tenancy
CREATE TABLE tenants (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  industry_pack_id UUID,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE tenant_users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','staff','cashier','homebutton_admin')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(tenant_id, user_id)
);

-- Phone number / Coexistence
CREATE TABLE phone_numbers (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  phone_number_id TEXT NOT NULL,
  waba_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('dedicated','coexistence')),
  access_token TEXT NOT NULL,       -- AES-256-GCM encrypted
  quality_rating TEXT,
  messaging_tier TEXT,
  last_history_sync_at TIMESTAMPTZ,
  app_last_opened_at TIMESTAMPTZ,   -- for the 14-day disconnect check
  status TEXT NOT NULL DEFAULT 'disconnected',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Consent (additive columns on contacts)
ALTER TABLE contacts
  ADD COLUMN opt_in_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (opt_in_status IN ('pending','yes','no')),
  ADD COLUMN opt_in_at TIMESTAMPTZ,
  ADD COLUMN opt_in_source TEXT,          -- qr, bill, referral, import, broadcast_yes
  ADD COLUMN consent_text TEXT;

-- Offer claim tracking
CREATE TABLE offer_codes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  broadcast_id UUID NOT NULL REFERENCES broadcasts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id),
  code TEXT NOT NULL UNIQUE,
  claimed_at TIMESTAMPTZ,
  redeemed_at TIMESTAMPTZ,
  redeemed_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Wallet / usage ledger
CREATE TABLE usage_ledger (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  category TEXT NOT NULL,   -- marketing, utility, authentication
  message_count INTEGER NOT NULL DEFAULT 0,
  cost_estimate NUMERIC(10,4) NOT NULL DEFAULT 0,
  balance_after NUMERIC(12,4),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Unified outbox
CREATE TABLE outbox (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp','sms')),
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','sending','sent','failed','dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 0,
  cost NUMERIC(10,4),
  run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Owner bot session
CREATE TABLE owner_sessions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  owner_phone TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'idle',  -- idle, awaiting_photo, awaiting_text, ...
  context JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Audit log
CREATE TABLE audit_log (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user','owner_bot','system')),
  actor_id TEXT,
  action TEXT NOT NULL,
  detail JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
```

---

## 7. Risks and security findings (ranked)

1. **High — policy/ban risk from broadcasting before consent enforcement exists.** Building D-section sends on this codebase today has no technical barrier to messaging non-opted-in contacts. Fix: ship §4 tasks 1–4 before any real broadcast goes out.
2. **High — unverified `npm audit` critical/high advisories (35 total, 2 critical).** Likely transitive dev-tooling (`vite`/`zod` via `shadcn`), but unconfirmed. Fix: run `npm ls zod` / `npm ls vite` to trace reachability; patch or accept with documented justification.
3. **Medium — unthrottled synchronous broadcast loop** (`src/app/api/whatsapp/broadcast/route.ts:132-195`). No per-second cap, no backoff, no DLQ — will both violate Coexistence rate limits and risk HTTP timeouts on larger campaigns. Fix: move to the outbox dispatcher in §5.
4. **Medium — inbound webhook message dedup gap.** Status updates are idempotent (`webhook/route.ts:245-276`) but inbound customer messages are inserted without checking for an existing `message_id` first — a Meta webhook retry can duplicate inbox messages. Fix: unique constraint + upsert on `messages.message_id`.
5. **Medium — no systematic input validation.** No zod/yup in application code; API routes rely on manual field checks. Low blast radius at single-tenant pilot scale, but should be closed before any multi-tenant exposure. 
6. **Medium — no observability.** 115 raw `console.*` calls, no error tracking, no tenant/request tracing — a pilot incident will be hard to diagnose after the fact. Fix: add Sentry (or similar) before go-live.
7. **Low — inconsistent cron-secret comparison.** `src/app/api/automations/cron/route.ts` uses `!==` while `src/app/api/flows/cron/route.ts` uses `timingSafeEqual` for the same class of secret. Fix: standardize on constant-time comparison.
8. **Low — CSP is `Report-Only`, not enforced** (`next.config.ts:9`). Fine during hardening, should flip to enforced before scaling past one trusted pilot deployment.
9. **Low — in-memory rate limiter and best-effort cron lock are explicitly single-instance.** Irrelevant for a one-shop pilot on one VPS; will silently stop working the moment there's horizontal scaling. Track as a pre-multi-tenant blocker, not a pilot blocker.

---

## 8. Phased roadmap

**Phase 0 — Pilot (2–3 weeks, dedicated number, not Coexistence).** Team of 5: 2 engineers on consent/opt-in + STOP handling + broadcast guard (§4 tasks 1–4, 7, 8), 1 on media-header + buttons + claim tracking (§4 tasks 5–6), 1 on the weekly digest + cron wiring (§4 tasks 9–10), 1 floating on QA/dry-run (§4 task 11) and the npm-audit/observability quick wins from §7. ~3 weeks is tight but realistic for this scope given the existing broadcast/delivery plumbing is already solid.

**Phase 1 — Multi-shop SaaS (4–6 weeks).** Introduce `tenants`/`tenant_users` and migrate every table's scoping (largest single effort); build the industry-pack config layer and seed the dress-shop pack from Phase 0's automations/templates; build the HomeButton ops console (A4); move rate limiting/cron locking to Redis; stand up the outbox abstraction (§5) and route existing WhatsApp sends through it. Team of 5, roughly: 2 on tenant migration (schema + RLS rewrite + data backfill), 1 on config/industry-pack layer, 1 on the ops console, 1 on the outbox + Redis migration.

**Phase 2 — SMS + bill sending + POS foundation.** Embedded Signup/Coexistence (B1–B3) if not already done for Phase 0; SMS adapter + DLT fields (H3) and channel router (H2) on top of the Phase 1 outbox; PDF bill generation + public bill page (H4); begin POS schema (`stock_movements`, `bill_lines` as append-only, following the existing `flow_run_events` idiom) and evaluate the monorepo conversion (I3) once a second client (Electron POS) actually needs the shared package.

---

## 9. Open questions

1. Is true Coexistence (keeping the shop's existing WhatsApp Business App number) a hard requirement for the pilot, or can the pilot launch on a dedicated Cloud API number while Coexistence/Embedded Signup is built in parallel? This materially changes the 3-week go/no-go.
2. Who owns the Meta Tech Provider application/review timeline, and is that already in progress independent of this codebase?
3. What's the expected claim-redemption flow in-store — does staff scan a code, type it into the CRM, or is there no POS yet to check against (relevant to how minimal the D5 build can be for the pilot)?
4. Is a single pilot shop expected to have multiple staff logins sharing one inbox, or is one login (the owner) acceptable for the pilot — this determines whether A1/A2 need any pilot-phase work at all.
5. Where does the `npm audit` critical/high finding actually resolve to (confirm dev-only before deprioritizing)?
6. Is there an existing marketing-site repo (`wacrm-site`, referenced in `README.md:15-16`) that already documents a deployment/ops runbook worth reusing for J4 (environments/backups)?
