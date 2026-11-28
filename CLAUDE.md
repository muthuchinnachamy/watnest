# WACRM — project rules for Claude Code

## Product
WACRM is a WhatsApp CRM by HomeButton Technologies for small Indian shops (dress, grocery, restaurant).
Phase 0 = pilot with ONE dress shop on a dedicated WhatsApp Cloud API number:
simple CRM + opt-in consent + image offer broadcasts with a "Claim offer" button + claim tracking + results report.
Out of scope for Phase 0: owner bot, POS, SMS, wallet/billing, Embedded Signup/Coexistence.

### Phase 1 (started, migration 023): multi-business WhatsApp accounts
`businesses` + `business_users` (a business can have multiple member users) + `whatsapp_accounts`
(a business can own multiple WhatsApp numbers) now exist. Every send path resolves credentials
through `src/lib/whatsapp/account-resolver.ts`'s `getWhatsAppClient` — never a direct
`whatsapp_config`/`whatsapp_accounts` query, and never a single global config. The webhook routes
inbound messages/statuses by `phone_number_id`; an unroutable one is parked in `webhook_events`
(`status='unrouted'`, full payload in `raw_payload`), never dropped silently.
`contacts`/`conversations`/`broadcasts`/`automations`/`flows` are still `user_id`-scoped — migrating
those to `business_id` is separate, much larger future work (see `docs/wacrm-readiness-audit.md`'s
Phase 1 sizing). The single-account Settings UI (`whatsapp-config.tsx`, `/api/whatsapp/config`)
still reads/writes the legacy `whatsapp_config` table unchanged; it is not yet a multi-account manager.

## Stack
Next.js 16 App Router, React 19, TypeScript (strict), Tailwind v4, shadcn/ui, Supabase (Postgres + Auth + Storage + Realtime + RLS), Vitest.
Meta Graph API is called only through src/lib/whatsapp/meta-api.ts.

## Rules
- Official WhatsApp Cloud API only. Never add unofficial libraries (whatsapp-web.js, Baileys, etc.).
- Every new table: RLS enabled, scoped the same way as existing tables (user_id = auth.uid()). Also add a nullable `tenant_id UUID` column for the future multi-tenant migration (not enforced yet).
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

## Working rules (token budget)Read docs/phase0/FIX_BROADCAST.md and do it.
- Do not commit or push unless I explicitly say so.
- Keep reports short: a table or max 15 lines. No full file dumps, no long diffs in chat.
- Read only the files needed for the task; use grep/glob first, then read the specific ranges.
- Tests: run only the related test files (npx vitest run <path> --reporter=dot). Run the full suite once at the end; show only failures.
- Never start the dev server or the worker inside this session; I run them in my own terminal.
- For broad codebase searches, use a subagent (Explore) and return only the conclusion.
- Never print tokens, secrets or .env values.