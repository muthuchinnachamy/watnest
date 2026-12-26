# Watnest: Client Onboarding & Platform Admin (P0, before the first clients)

Save this file as `docs/phase0/ADMIN_CLIENT_MANAGEMENT_P0.md`. Paste the prompt into Claude Code.
Part A is an audit; it reports first. Parts B–H build only what is missing.

```text
Task: CLIENT ONBOARDING + PLATFORM ADMIN (P0). Client onboarding starts in 3 days.
Rules:
- Audit first, then build only what is missing.
- Do not break existing flows.
- New migrations numbered after the latest one: idempotent, BEGIN/COMMIT, RLS by business_id.
- Never print secrets.
- Run the related tests while building; at the end run the full suite + test:regression + lint + typecheck + build.
- One local commit per part; push when all green.

Roles (confirm or fix):
- platform_admin: email in PLATFORM_ADMIN_EMAILS (Home Button team). Sees all businesses.
- owner: business_users.role='owner'. Manages their own business + team.
- staff: business_users.role='staff'. Inbox/contacts/broadcasts of their business only; no billing, team, plan or connect.

====================================================================
PART A: AUDIT (report as a table: Item | Exists? | Where (file/route/table) | Gaps)
====================================================================
A1. Platform admin: how is it detected, and which routes/pages are admin-only (server-enforced, not just hidden in the UI)?
A2. Admin → Businesses: list, create business + owner invite, view details. What exists?
A3. Client separation:
    - Can an owner/staff ever see the Admin menu, another business's data, or the admin APIs?
    - Check the middleware, API guards and RLS.
A4. Team: owner invites staff (exists?), removes staff, changes role, resends invite, revokes a pending invite.
    Does removal revoke access immediately (business_users row deleted + session check)?
A5. Business status: is there any active / suspended / archived concept? What happens on login/API/webhooks?
A6. Plans: where is plan stored per business (migration 031?); is any UI to set it; any enforcement?
A7. Error tracking: is any Sentry or similar present; how are errors logged today (console only?).
A8. Activity visibility:
    - what exists for admin to see per business: last login, messages in/out, broadcasts, failures, webhook_events (unrouted), template statuses;
    - is there any audit log table?
A9. Debug/support tools: can admin view a business's inbox/settings as support (read-only)? Is there an impersonation feature (and is it safe)?
A10. Onboarding: what does the flow look like today from "admin creates business" to "client sends first broadcast"? List every manual step.
STOP after Part A only if something blocks; otherwise continue with B–H for every gap.

====================================================================
PART B: BUSINESS LIFECYCLE (platform admin)
====================================================================
1. Migration:
   - businesses.status text check in ('active','suspended','archived') default 'active';
   - suspended_reason text, suspended_at, archived_at;
   - plan_code text default 'business' (keep existing businesses working);
   - plan_overrides jsonb default '{}';
   - trial_ends_at timestamptz null;
   - notes text (admin-only notes);
   - created_by uuid.
2. Admin → Businesses list:
   - columns: name, owner email, plan, status, WhatsApp connected (number + connection type), staff count, contacts count, last activity, messages last 7 days, failed sends last 7 days, created date;
   - search + filter by status/plan;
   - CSV export.
3. Admin → Business detail page with tabs:
   - Overview (stats above + checklist status);
   - Team (owner/staff list);
   - WhatsApp (accounts, status, quality, sync state);
   - Plan;
   - Activity (audit log);
   - Errors (recent failures);
   - Notes.
4. Actions (each needs a confirm dialog + a reason, and writes the audit log):
   - Create business + invite owner (existing; verify it).
   - Change plan (broadcast / smart / business / pro) + optional override + trial end date.
   - Suspend: the business users see a full-screen "Account suspended, contact Home Button" page (EN + TA). All write APIs return 403.
     Broadcasts/scheduled jobs/auto-replies stop. Inbound webhooks are STILL stored (never lose customer messages), but there are no auto-replies except STOP opt-out.
   - Reactivate.
   - Archive (soft delete):
     - same as suspend + hidden from the default list;
     - the data is kept;
     - the WhatsApp account is marked disconnected locally.
     No hard delete in the UI.
   - Resend the owner invite / change the owner email (with a new invite).
5. Enforcement: one server helper assertBusinessActive(business_id), used by every write API, the broadcast worker, the cron jobs and the flow engine. Tests for each.

====================================================================
PART C: TEAM MANAGEMENT (owner + platform admin)
====================================================================
1. Settings → Team (owner):
   - list members (name, email, role, status: active / invited / expired);
   - invite staff;
   - resend/revoke invite;
   - change role (owner ↔ staff, but there must always be at least one owner);
   - remove member.
2. Remove = delete the business_users row + immediately invalidate access. Every request checks membership server-side, so the next API call fails with 403 and the UI logs them out of that business. The audit log records it.
3. Staff cannot see Team/Plan/Billing/Connect Number/Admin; the APIs enforce it.
4. Seat limit from the plan (users: broadcast 1, smart 2, business 5, pro 10). Inviting beyond the limit → an upgrade message (EN + TA). Platform admin can override.
5. Platform admin can do all of this from Admin → Business → Team.
6. Edge cases:
   - the same email invited to two businesses: decide how it's handled today (migrations 036/037 raise when a user maps to >1 business). For now, block inviting an email that already belongs to another business with a clear message "This email is already used by another business"; agency mode comes later.
   - Tests for this.

====================================================================
PART D: PLAN SETUP (minimum for launch)
====================================================================
1. src/lib/billing/plans.ts, the single source of truth (all prices + GST; yearly = 10 months):
   - broadcast ₹399/m ₹4000/yr: contacts 2000, users 1, inbox (manual reply) yes, broadcasts + templates yes, auto-reply/flows no, offers/coupons no, catalog no, leads no, reports basic.
   - smart ₹699/m ₹7000/yr: contacts 5000, users 2, + auto-reply (greeting/menu, keyword replies, away message), 1 industry flow.
   - business ₹1299/m ₹13000/yr: contacts 10000, users 5, + all flows/packs, offers/coupons QR, catalog, leads, full monthly report.
   - pro: contact sales (admin-assignable only): contacts 25000, users 10, everything.
   - Setup fees: coexistence ₹500, api_only ₹1499; done-for-you add-on ₹1499; waived on yearly.
2. getEntitlement(business_id) = plan limits merged with plan_overrides. Enforce on the server:
   - contacts create/import limit;
   - staff invite limit;
   - auto-reply/flow runtime (STOP/START always works);
   - offers/catalog/leads APIs → 403 with an upgrade message.
   Hide or lock the UI with an "Upgrade" badge.
3. Settings → Plan (owner, read-only):
   - current plan, limits, usage meters (contacts, users, broadcasts this month);
   - "Contact Home Button to upgrade" (WhatsApp link to the Home Button number).
4. Existing businesses default to 'business' so nothing breaks.

====================================================================
PART E: ERROR TRACKING + LOGGING
====================================================================
1. Sentry (@sentry/nextjs) for server + client + the worker (separate Sentry project tag "worker"):
   - DSN from env SENTRY_DSN (optional; no-op if unset);
   - environment = production/dev;
   - release = the git sha;
   - tracesSampleRate 0.1;
   - tag every event with business_id + user role (never PII like message bodies or phone numbers);
   - beforeSend scrubs tokens, emails, phone numbers and message text.
2. A structured logger (pino or the existing one): JSON lines with level, msg, business_id, route, request_id; no secrets/PII. PM2 logs stay readable.
3. Table app_errors (business_id null-able, source: api|worker|webhook|cron, code, message (scrubbed), context jsonb, occurred_at) for errors admins should see in-app: send failures, template rejects, webhook signature failures, payment-method blocks, sync failures. Keep 30 days (cleanup in the existing cleanup cron).
4. Admin → Errors page: filter by business/source/date, plus a count badge on the admin dashboard. The business detail page has an Errors tab.
5. Owner-facing: a friendly banner for actionable errors only (WhatsApp disconnected, payment method missing, template rejected) in EN + TA.

====================================================================
PART F: ACTIVITY + AUDIT LOG
====================================================================
1. Table audit_log (id, business_id null-able, actor_user_id, actor_role, action, target_type, target_id, metadata jsonb (no secrets), ip, created_at). RLS: platform admin reads all; an owner reads their own business's entries (excluding platform-admin internal notes).
2. Log at least these:
   - login;
   - business created/suspended/reactivated/archived;
   - plan changed;
   - member invited/removed/role changed;
   - WhatsApp connected/disconnected;
   - broadcast created/sent/cancelled;
   - template submitted;
   - settings changed;
   - support-view started/ended.
3. Admin dashboard (home for platform admin):
   - totals: businesses by status/plan, messages today/7d, broadcasts today, active businesses (activity in 7d), errors 24h;
   - lists: "needs attention" (disconnected numbers, payment blocks, template rejects, suspended, invites not accepted after 3 days) and the latest signups.
4. Owner: Settings → Activity (their business's audit log, last 90 days).

====================================================================
PART G: SUPPORT / DEBUG MODE (safe, read-only)
====================================================================
1. The platform admin can "Open as support (read-only)" for a business. The UI shows that business's inbox/contacts/broadcasts/settings with a red banner "Support view: read-only — <business>". All write actions are disabled server-side for this mode.
2. Start/stop is audit-logged. It auto-expires after 30 minutes.
3. NO impersonation of user sessions and NO password access.
4. Debug panel in Admin → Business:
   - last 50 webhook events (type, status, error; no message bodies);
   - last 20 send attempts with the Meta error code/message;
   - template statuses;
   - a WhatsApp health check button (calls Graph for phone status/quality/messaging limit; tokens never shown);
   - "Re-subscribe webhooks" (subscribed_apps) button.

====================================================================
PART H: QUICK CLIENT ONBOARDING (admin-assisted, for launch)
====================================================================
1. Admin → "New client" wizard (one page, about 5 minutes):
   - business name, owner name, owner email, owner WhatsApp number, industry (dress_shop, real_estate, grocery, restaurant_catering, digital_marketing_agency, other), language (Tamil/English/both), plan, billing cycle, setup fee paid (yes/no + reference), connection type (coexistence/api_only), notes.
   - Create → business + owner invite email + audit log.
2. Business onboarding checklist (stored per business; visible to admin + owner on the dashboard with progress %):
   - owner accepted invite;
   - WhatsApp connected;
   - payment method added in Meta (manual tick by admin);
   - templates approved (auto from the template statuses: ≥1 approved);
   - contacts imported (≥10);
   - opt-in QR downloaded;
   - first broadcast sent;
   - staff added (optional).
   Each item auto-ticks where it can be detected; admin can tick it manually with a note.
3. The owner's first login shows a welcome screen (EN + TA): a 3-step guide (connect WhatsApp → import contacts → send first broadcast) with links, then the checklist.
4. A WhatsApp-share message template for admin to send the client after creation (EN + TA): login link, what to keep ready (Business app 7 days, 2FA off, Facebook login, payment card).

====================================================================
TESTS (must exist)
====================================================================
- Owner/staff can never call the admin APIs (403), never read another business (RLS test with 2 businesses).
- Staff blocked from team/plan/connect APIs.
- Suspend → write APIs 403, broadcasts/cron/flows skip, inbound webhook still stored, STOP still works; reactivate restores everything.
- Archive hides the business from the default list; the data remains.
- Remove member → the next API call is 403.
- Seat limit + contacts limit per plan; plan_overrides respected; existing businesses default 'business'.
- Support view is read-only server-side, expires, and is audit-logged.
- The Sentry scrubber removes tokens/phones/emails/message text (unit test on beforeSend).
- The audit log is written for each listed action.
- The checklist auto-ticks from real events.

DOCS
- docs/ADMIN_GUIDE.md (for the Home Button team, English):
  - onboard a client in 10 minutes;
  - change plan;
  - suspend/reactivate;
  - remove staff;
  - use support view;
  - read errors;
  - common Meta errors and their fixes.
- Update DEPLOY_VPS.md + .env.production.example (SENTRY_DSN, etc.).

Report:
- Part A table;
- the files per part, migrations, tests and results;
- anything left out.
```
