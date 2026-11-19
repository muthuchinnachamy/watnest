# WACRM — project rules for Claude Code

## Product
WACRM is a WhatsApp CRM by HomeButton Technologies for small Indian shops (dress, grocery, restaurant).
Phase 0 = pilot with ONE dress shop on a dedicated WhatsApp Cloud API number:
simple CRM + opt-in consent + image offer broadcasts with a "Claim offer" button + claim tracking + results report.
Out of scope for Phase 0: owner bot, POS, SMS, wallet/billing, multi-tenant migration, Embedded Signup/Coexistence.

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