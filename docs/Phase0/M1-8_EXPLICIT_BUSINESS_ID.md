# M1-8: pass business_id explicitly everywhere, then drop the trigger

## Why this exists

Migration 034 made `business_id` `NOT NULL` on 29 tenant tables and dropped
the `trg_set_business_id` fallback triggers, on the belief that every app-code
insert path had already been updated to set `business_id` explicitly. A
regression run (`docs/Phase0/REGRESSION_M1.md` Part A) and a follow-up code
audit found that belief was wrong across a wide surface — mostly
service-role paths (webhook, automations, flows) that only ever had a
`userId` or a parent row id in scope, never a `businessId` variable.

Migration 035 restored the triggers as a safety net (so NOT NULL is always
satisfiable) and migration 036 made the trigger refuse to guess when a
user belongs to zero or more than one business (it raises instead). Both
are intentionally temporary scaffolding, not the end state — a trigger
that infers a tenant boundary from `user_id` is exactly the kind of
implicit behavior migration 034 was trying to get rid of, and once every
caller sets `business_id` directly, nothing calls the fallback path.

## What "done" means

Every row below is inserted/upserted with `business_id` already in the
payload — the trigger never has to fire for it. Once every row in this
list is checked off:

1. Confirm via logging/monitoring (or a temporary `RAISE WARNING` added to
   each trigger function) that the fallback path hasn't fired in
   production for some real traffic window.
2. Write migration 037: `DROP TRIGGER trg_set_business_id` on all 29
   tables, then `DROP FUNCTION` the 8 `set_business_id_from_*` functions
   (mirrors migration 034's step 3, this time for real).
3. Re-run `npm run test:regression` — the SAFETY check (dual-membership
   insert without `business_id`) should now fail at the apps's own call
   site, not wait for the trigger to catch it; consider moving that
   assertion into each call site's own unit test instead once the trigger
   is gone.

Do not implement any row below yet — this file is the checklist only.

## Checklist

| # | File | Table | How to get `business_id` |
|---|---|---|---|
| 1 | `src/app/api/whatsapp/webhook/route.ts` — `logWebhookEvent()` | `webhook_events` | Caller (`processMessage`) already has `config.business_id` in scope — thread it into `logWebhookEvent`'s signature. |
| 2 | `src/app/api/whatsapp/webhook/route.ts` — `handleReaction()` | `message_reactions` | Caller (`processMessage`) already has `config.business_id` — thread it into `handleReaction`'s signature. |
| 3 | `src/lib/broadcasts/button-actions.ts` — button-response insert (`handleButtonTap`) | `button_responses` | `handleButtonTap` is invoked from the webhook where `config.business_id` is known — thread `businessId` through its args. |
| 4 | `src/lib/broadcasts/button-actions.ts` — `resolveOrSeedBookVisitStage`/`createBookVisitDeal` | `pipelines` | Same threading as #3 — pass `businessId` straight through, no new lookup needed. |
| 5 | `src/lib/broadcasts/button-actions.ts` — default stage seed | `pipeline_stages` (bulk insert) | Same threading as #3; the `pipelines` row was just created in the same function with the same `businessId`. |
| 6 | `src/lib/broadcasts/button-actions.ts` — book-visit stage seed | `pipeline_stages` (single insert) | Same as #5. |
| 7 | `src/lib/broadcasts/button-actions.ts` — `createBookVisitDeal` | `deals` | Same threading as #3. |
| 8 | `src/lib/automations/engine.ts` — execution logging | `automation_logs` | The `automation` row is already loaded (has `.user_id`) — add `business_id` to its `SELECT` and use `automation.business_id` directly, no extra query. |
| 9 | `src/lib/automations/engine.ts` — step resumption | `automation_pending_executions` | Same as #8 — `automation.business_id`. |
| 10 | `src/lib/automations/engine.ts` — `add_tag` step | `contact_tags` | Use `args.automation.business_id` (same business as the automation that's tagging) rather than a separate contact lookup. |
| 11 | `src/lib/automations/engine.ts` — `create_deal` step | `deals` | Same as #8 — `args.automation.business_id`. |
| 12 | `src/lib/automations/meta-send.ts` — every bot-sent message | `messages` | Every call site already has `conversationId` — cheapest fix is resolving `business_id` from `conversations` once inside this one shared function, rather than threading it through every caller (engine.ts, button-actions.ts's replies, qr-optin/demo-greeting's replies all funnel through here). |
| 13 | `src/lib/flows/engine.ts` — `startNewRun` | `flow_runs` | The `flow` row is already loaded (has `.user_id`) — add `business_id` to its `SELECT` and use `flow.business_id` directly. |
| 14 | `src/lib/flows/engine.ts` — `logEvent` | `flow_run_events` | The active `flow_run` is already in scope — use `run.business_id` (add to its `SELECT` if not already fetched). |
| 15 | `src/lib/flows/engine.ts` — `set_tag` node | `contact_tags` | Thread the current `flow_run.business_id` (or `flow.business_id`) through to the node handler, same reasoning as #10. |
| 16 | `src/lib/flows/meta-send.ts` — `engineSendText` | `messages` | Same as #12 — resolve from `conversationId` inside this function. |
| 17 | `src/lib/flows/meta-send.ts` — `sendInteractiveViaMeta` | `messages` | Same as #12/#16. |
| 18 | `src/app/api/flows/cron/route.ts` — timeout event | `flow_run_events` | The due `flow_run` row (`r`) is already selected from `flow_runs` — add `business_id` to that `SELECT` and use `r.business_id`. |
| 19 | `src/lib/contacts/qr-optin-webhook.ts` — `handleQrOptInMessage`'s own tag upsert (~line 266) | `contact_tags` | Trivial — `businessId` is already a parameter of `handleQrOptInMessage` (`HandleQrOptInArgs.businessId`); just add it to this one upsert payload. |
| 20 | `src/app/api/whatsapp/broadcast/route.ts` — recipient queueing *(authenticated route, not service-role, but the same gap)* | `broadcast_recipients` | The `broadcasts` row was inserted earlier in the same request with an explicit `business_id` — reuse that same local variable. |

## Already fixed (not on the checklist)

- `insert_inbound_message()` SQL RPC — `p_business_id` param added, migration 035.
- `src/lib/contacts/demo-greeting-webhook.ts` — both `contact_tags` upserts (`recordDemoProspect`, `handleGreetingMessage`'s YES branch) now set `business_id` explicitly; `tags`/`app_media` writes in this file already did.
- `src/lib/contacts/qr-optin-webhook.ts` — `tags` insert (`findOrCreateTag`) and `contact_coupons` insert (`getOrCreateCoupon`) already set `business_id` explicitly. Only the one `contact_tags` upsert (#19 above) remains.

## Intentionally excluded

- `recordUnroutedEvent()` (`src/app/api/whatsapp/webhook/route.ts`) writing `webhook_events` with `business_id = NULL` — an unrouted `phone_number_id` matches no `whatsapp_accounts` row, so there is genuinely no business to attach to. This is permanent, documented behavior (migration 035's `CHECK (business_id IS NOT NULL OR status = 'unrouted')`), not a gap to close.
