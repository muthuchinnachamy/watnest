# Admin Guide (Home Button team)

For platform admins — anyone whose email is in `PLATFORM_ADMIN_EMAILS`. Admin pages live under `/admin`, gated by that env var (not a DB role).

## Onboard a client in 10 minutes

1. Go to **Admin → Admin** (`/admin`) for the overview, or **Admin → Businesses → Create business**.
2. Fill in: business name, industry, city, owner name/phone/email, plan, language, billing cycle, connection type (`api_only` or `coexistence`), setup fee paid + reference, notes.
3. Submit. This creates the business (14-day trial), emails the owner an invite, and writes an audit log entry.
4. The dialog then shows a WhatsApp message (English + Tamil) — copy it and send it to the owner on WhatsApp. It has their login link and what to have ready before connecting their number:
   - Their Meta Business app installed 7+ days
   - 2FA off on their Facebook login (temporarily)
   - The Facebook login that manages their Business account
   - A payment card to add in Meta Business Manager
5. Open the business's detail page (**Admin → Businesses → [name]**) to track onboarding progress — the checklist card shows 7 auto-detected items plus one manual one ("payment method added in Meta" — tick it yourself once the owner confirms, with an optional note).
6. Once the owner connects their number and sends a test message, the checklist fills in on its own.

## Change a plan

Business detail page → the plan field is editable inline. Changing it is audit-logged (`admin_updated_plan`) and takes effect immediately — the owner's Settings → Plan tab reflects the new limits right away. Plan tiers: **broadcast** (₹399/mo) → **smart** (₹699) → **business** (₹1299) → **pro** (contact sales). Per-business overrides (contacts/staff limits) can be set via `plan_overrides` if a client needs a one-off exception — ask an engineer, this isn't exposed in the UI yet.

## Suspend / reactivate / archive

Business detail page → the status dropdown. **Suspend** and **archive** require a reason; **reactivate** doesn't.

- **Suspended**: the business's write APIs 403, broadcasts/automations/flows skip it, but the inbound WhatsApp webhook still stores messages and STOP/opt-out still works. Nothing is deleted.
- **Archived**: hidden from the default businesses list (switch the status filter to "archived" to see it) — the data stays, nothing is deleted.
- **Reactivate**: restores full access immediately, no waiting period.

All three are audit-logged with the before/after status and reason.

## Remove staff

Business detail page → Team panel, or the owner does it themselves from Settings → Team. Removing a member's access is immediate — their very next API call gets a 403. A business can never be left with zero owners (the UI blocks it).

## Use the support view

On a business's detail page, click **"Open as support (read-only)"**. This opens a dedicated summary page — inbox, contacts, broadcasts, settings — that is **read-only by construction**: it's a separate set of GET-only API routes, not the owner's live pages with extra permissions bolted on, so there's no risk of accidentally writing something on the client's behalf.

- The session auto-expires after 30 minutes (shown as a countdown in the red banner).
- Starting and ending a session is audit-logged.
- There is no impersonation and no password access — you never become the user, you just see a read-only summary of their business.
- Click "End support session" when you're done, or let it expire.

## Read errors

**Admin → Errors** (sidebar, badge shows unacknowledged count from the last 24h) lists `app_errors`: webhook signature failures, rejected templates, failed broadcasts, failed template syncs. A business's own Errors tab (on its detail page) narrows this to that business only. Each row has a `source` (api/worker/webhook/cron), a `code`, and a `context` blob — the `code` tells you what to do next (see below).

The **Debug panel** (further down the business detail page) has three more things when a specific business's WhatsApp setup looks wrong:
- Last 50 webhook events and their delivery status (no message bodies shown).
- Last 20 broadcast send failures with Meta's own error code/message.
- A **"WhatsApp health check"** button — calls Meta directly for that number's current status/quality rating, no need to open Meta Business Manager.
- A **"Re-subscribe webhooks"** button — fixes the common "webhooks stopped arriving" case without re-doing the whole connect flow.

## Common Meta errors and their fixes

| Error / symptom | Likely cause | Fix |
|---|---|---|
| Error code 10, 100, or 200 during Connect Number | We don't have permission on this WhatsApp Business Account yet | Have the client share the WABA with `homebutton.tech` as a partner (Full control) in Meta Business Manager, assign it to our system user, then retry Connect Number. |
| Template stuck in "Rejected" | Meta's content review rejected it — usually the body text looks promotional for a Utility template, or a variable placeholder isn't realistic | Check the rejection reason on Settings → Templates (or the business's Debug panel), fix the wording, resubmit. |
| Broadcast shows 0 sent, status "failed" | No recipients had `opt_in_status = 'yes'`, or every send failed (check the Debug panel's send-failures list for the Meta error code) | If it's an opt-in issue, the broadcast simply had nobody eligible — this is expected, not a bug. If every row has the same Meta error code, that's usually a token/number health issue — run the health check. |
| WhatsApp number shows "disconnected" or a low quality rating | Meta throttled or paused the number (usually a spam-report or policy issue), or the token needs refreshing | Run the health check for the current Meta-reported status. If it's a policy/quality issue, that's between the client and Meta — we can't fix it from here. |
| "Webhooks stopped arriving" (messages not showing up in inbox) | The app's webhook subscription on that WABA got dropped (can happen after Meta-side changes) | Debug panel → "Re-subscribe webhooks". |
| Sync from Meta fails on Settings → Templates | Token expired or number not configured | Check `/api/business/errors` (owner sees this as a banner on their dashboard too) for the `template_sync_failed` error, then re-run Connect Number if the token is the issue. |

## Notes

- Nothing here needs `SENTRY_DSN`/`SENTRY_AUTH_TOKEN` configured — error tracking works (writes to `app_errors`, shown in the UI) without Sentry; those env vars just add external alerting on top, and are safe to leave unset.
- Settings → Activity (owner-facing) and this guide's admin pages both read from the same `audit_log` table — an owner never sees platform-admin-internal rows (support sessions, admin notes), only their own business's actions.
