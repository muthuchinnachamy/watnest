# WACRM — project rules for Claude Code

## Product
WACRM is a WhatsApp CRM by HomeButton Technologies for small Indian shops (dress, grocery, restaurant).
Phase 0 = pilot with ONE dress shop on a dedicated WhatsApp Cloud API number:
simple CRM + opt-in consent + image offer broadcasts with a "Claim offer" button + claim tracking + results report.
Out of scope for Phase 0: owner bot, POS, SMS, wallet/billing.

### Coexistence + in-app Embedded Signup (2026-12-27, STATUS.md open item 3)
In-app Embedded Signup v4 (behind `ES_ENABLED`) lets an owner connect WhatsApp from
Settings instead of the admin-run manual/API-only flow, and adds Coexistence (WhatsApp
Business app + Cloud API sharing one number). Spec: `docs/Phase0/COEXISTENCE_EMBEDDED_SIGNUP.md`.
`whatsapp_accounts.onboarding_type` (migration 023's pre-declared `'embedded'`/`'coexistence'`
values) is the single source of truth for how/what a number is — never add a parallel
`connection_type` column on `whatsapp_accounts` (that name is already `businesses.connection_type`,
migration 056's distinct "admin's upfront intent" field). `link_status` (migration 058) is
"is this number still linked to us", independent of `status` (Meta's raw phone-health string,
untouched, compared via `isConnectedStatus()`).

### Phase 1 (started, migration 023): multi-business WhatsApp accounts
`businesses` + `business_users` (a business can have multiple member users) + `whatsapp_accounts`
(a business can own multiple WhatsApp numbers) now exist. Every send path resolves credentials
through `src/lib/whatsapp/account-resolver.ts`'s `getWhatsAppClient` — never a direct
`whatsapp_config`/`whatsapp_accounts` query, and never a single global config. The webhook routes
inbound messages/statuses by `phone_number_id`; an unroutable one is parked in `webhook_events`
(`status='unrouted'`, full payload in `raw_payload`), never dropped silently.
All tenant tables (migrations 033/034, M1-7) are now `business_id`-scoped with membership-based
RLS via `business_users` (owner or staff, checked through `is_business_member()`) — `user_id` on
these tables is `created_by` only, not a scope boundary. The single-account Settings UI
(`whatsapp-config.tsx`, `/api/whatsapp/config`) still reads/writes the legacy `whatsapp_config`
table unchanged; it is not yet a multi-account manager.

## Stack
Next.js 16 App Router, React 19, TypeScript (strict), Tailwind v4, shadcn/ui, Supabase (Postgres + Auth + Storage + Realtime + RLS), Vitest.
Meta Graph API is called only through src/lib/whatsapp/meta-api.ts.

## Rules
- Official WhatsApp Cloud API only. Never add unofficial libraries (whatsapp-web.js, Baileys, etc.).
- Every new tenant table: RLS enabled, `business_id UUID NOT NULL REFERENCES businesses(id)`, policy via `is_business_member(business_id)` — never `user_id = auth.uid()` as the scope boundary. `user_id` (if present) means created_by only.
- Migrations: new sequential file in supabase/migrations/, idempotent (IF NOT EXISTS), never edit old migrations.
- Server-side code that uses the service role must check ownership explicitly.
- Validate all new API inputs with zod. Return typed errors.
- Use constant-time comparison (crypto.timingSafeEqual) for every secret check.
- Marketing messages may ONLY go to contacts with opt_in_status = 'yes'. This is enforced in the backend, never only in the UI.
- Phone numbers are stored in E.164 (+91XXXXXXXXXX). Use src/lib/whatsapp/phone-utils.ts.
- UI: use the design tokens and components from the premium UI system (T11). No ad-hoc colors. Every user-facing string supports English + Tamil where noted.
- Write Vitest tests for every new lib function and for webhook branches you add.
- Keep files under ~400 lines; extract components/hooks.
- After changes run: npm run lint && npm run typecheck && npm test && npm run build.

## Working rules (token budget)
- Current status and next tasks: docs/Phase0/STATUS.md
- Do not commit or push unless I explicitly say so — every time, not just once per task; a prior session's (or a saved memory's) blanket OK does not carry over.
- Keep reports short and proportionate to the change — a compact table or short summary; no full file dumps, no long diffs in chat.
- Read only the files needed for the task; use grep/glob first, then read the specific ranges.
- Tests: run only the related test files (npx vitest run <path> --reporter=dot). Run the full suite once at the end; show only failures.
- Never start the dev server or the worker inside this session; I run them in my own terminal.
- For broad codebase searches, use a subagent (Explore) and return only the conclusion.
- Never print tokens, secrets or .env values.