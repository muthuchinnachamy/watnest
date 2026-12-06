# WACRM status — what's done, what's next

Living doc. Update it whenever a milestone lands or the priority list changes
— don't let it drift out of date the way a one-off report would.

## Done

### T1–T9 — Phase 0 core (single demo number)
| # | What | Evidence |
|---|---|---|
| T1 | Consent model (opt-in/opt-out, contact_consent_events) | migration 013, `bfffb29` |
| T2 | Inbound webhook idempotency (dedupe by `message_id`) | migration 014, `cc96cf0` / `9b55229` |
| T3 | STOP/START keyword handling, English + Tamil | `9f17379` |
| T4 | QR opt-in ("OFFERS #tag") + welcome coupon | migration 022, `9cfa97e` |
| T5 | Broadcast consent guard (marketing only to opt_in_status='yes') | `f25646a` |
| T6 | Queued, throttled broadcast worker | migration 018, `6d6ba7d` |
| T7 | IMAGE header templates for broadcasts | migration 019, `740e033` |
| T8 | Generic quick-reply button actions (claim_offer/book_visit/get_details/price_list) | migration 020, `ba756fc` |
| T9 | Monthly/weekly results report, owner WhatsApp summary, `/reports` | migration 032, `3b85d2d` |

### M1-0 … M1-7 — multi-business (Phase 1)
| # | What | Evidence |
|---|---|---|
| M1-0 | Status check + closed the open T1–T8 gaps (greeting/demo-video auto-reply, #demo vs shop-tag keyword routing) | migration 021 (`021_greeting_demo.sql`) |
| M1-1 | `whatsapp_accounts` per business, `getWhatsAppClient` token resolver, webhook routes by `phone_number_id` | migration 023 |
| M1-2 | Platform admin, `/admin/businesses`, owner invite, business roles (owner/staff) | migrations 024, 026 |
| M1-3 | Per-business welcome offer, QR tag routing, QR download (PNG/SVG) | migrations 022, 027, 028 |
| M1-4 | Connect a shop number (partner-shared WABA, manual), templates-per-business, coupon single-source-of-truth fix | `a952b32` (see `M1-4_CONNECT_NUMBER.md`) |
| M1-5 | Plans/feature flags, trial handling, Watnest's own sales lead pipeline | `0abc7c9` |
| M1-6 code | Deploy readiness: `scripts/check-env.ts`, `/api/health`, protected cron route, `supabase/bootstrap.md`, `docs/DEPLOY.md` | see `M1-6_PRODUCTION_DEPLOY.md` — **the actual production deployment itself is still pending, see #3 below** |
| M1-7 | `business_id` tenant scoping on all 29 tenant tables, membership RLS via `is_business_member()` | migrations 033–036, `2014dff` / `0e279e4` |

### Other completed work
- **Regression suite** — `scripts/regression-m1.ts` / `npm run test:regression`: real auth sessions (not service role) exercise RLS, staff-vs-owner gating, coupon redemption, report metrics, and a simulated signed webhook against the real dev DB. Caught and fixed the `business_id` gaps migration 034 missed (`0e279e4`).
- **Auth fixes** — invited users getting stuck with no working password: session resolution now handles both PKCE and implicit link formats explicitly, and the password+confirmation write moved server-side (`/api/auth/accept-invite`, service-role Admin API) (`7b7824a`).
- **Catalog demo** — WhatsApp product-catalog flow for the Watnest Demo business: language picker → main menu → category → product cards (photo+caption+buttons in one message) → Interested/Ask details/Visit shop/Hold/Talk-to-shop, each creating a `product_enquiries` row; `/enquiries` live dashboard; coupon issuing reused from the QR opt-in flow. Built as a dedicated module (`src/lib/catalog/*`), not on `src/lib/flows/*` — that engine has no image/location node types and can't branch on a dynamic product id. Full spec: `docs/Phase0/DEMO_CATALOG_FLOW.md`.
- **Guided prospect flow** (this session, `4c7356d`) — replaced the old lead question (which raced with the catalog's own language picker, see former pending item 1) with a single resumable flow driven by `leads.capture_step`: demo video → language → role (owner/agent-individual/other) → business type (role-dependent list, "Other" asks free text) → mandatory details (confirm/change the WhatsApp profile name, then shop/business name + area for an owner, or just area for an individual/other) → "See a demo"/"Talk to us" → catalog → post-catalog CTA (book a call/pricing/talk to us). Phone is always read from WhatsApp, never asked. An unrelated free-text reply (blank, or MENU) is re-asked once politely before being accepted as-is, so no one gets stuck. "START" replays the whole thing; "MENU" still jumps straight into the catalog. Every field lands on the `leads` row and is now shown on `/admin/leads`. All branches (owner, individual, "Other", the Change-name path, and the re-ask) verified live end-to-end on the real demo WhatsApp number, not just in tests.

## Migrations
Applied through **041** (`041_prospect_flow_mandatory_details.sql` — `business_name`, `reask_count`, and the mandatory-details `capture_step` states). 41 migration files total, run via the Supabase SQL Editor in numeric order per `supabase/bootstrap.md` (no CLI/migration-runner yet). Full test suite: 880 passing.

## Pending (priority order)

1. **Catalog for every business + catalog management UI** — the catalog flow is gated to the single Watnest Demo business (`isDemoBusiness()`) for tonight's pitch. Needs: (a) a per-business enable flag instead of the hardcoded demo-business gate, (b) the Settings → Catalog management UI from `DEMO_CATALOG_FLOW.md` section 5 (product/category list, add/edit form with image upload, active toggle, sort) — not built, section 5 was explicitly out of scope for the first pass.
2. **Deploy** — M1-6's prep work (health check, env validation, cron route, deploy doc) is done, but WACRM isn't actually running at a public production URL yet. Needs: stand up the production Supabase project (Mumbai region, per `supabase/bootstrap.md`), deploy to Vercel per `docs/DEPLOY.md`, point the real domain and Meta webhook URL at it.
3. **Home Button Meta production setup** — move off the shared/demo WABA onto Home Button's own production Meta Business Manager / WABA: verified business, display name approval, production system user, billing (distinct from the demo WABA's billing-currency fix done this session, which only unblocked the *demo* number).
4. **Subscription billing** — `businesses.plan` / `trial_ends_at` / feature gating exist (M1-5), but there's no real payment collection or invoicing wired up — plans are currently manual/trust-based.
5. **Opt-in kit** — beyond the existing digital QR download (PNG/SVG, M1-3), a ready-to-print physical kit for shops (standee, counter card, instructions) doesn't exist yet.
6. **Mobile check** — a responsive/UX pass on the dashboard for phone-sized screens hasn't been done; shop owners will likely check the dashboard from their phone, not a laptop.
7. **Monitoring** — no error tracking, alerting, or uptime monitoring beyond `console.error` logging. Needs a real error tracker (e.g. Sentry) and at minimum an uptime check on `/api/health`.
8. **M1-8: explicit `business_id` everywhere** — migration 034 made `business_id NOT NULL` and dropped the fallback triggers assuming every insert path set it explicitly; the regression suite proved that wrong, so migrations 035/036 restored the triggers as a temporary safety net. `docs/Phase0/M1-8_EXPLICIT_BUSINESS_ID.md` has the full 20-item checklist (mostly service-role paths — webhook, automations, flows — that only have a `userId` in scope today). Once every row on that list sets `business_id` explicitly, write the migration that drops the trigger for real.
9. **M2: Embedded Signup** — Embedded Signup v4 + Coexistence ("Connect WhatsApp" button for owners), replacing the current manual partner-shared WABA connection (M1-4). Blocked on homebutton.tech being approved as a Meta Tech Provider — explicitly out of scope until then.
