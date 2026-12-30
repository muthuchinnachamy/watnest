# Watnest: Industry Flow Packs (Claude Code prompt)

Save this file as `docs/Phase0/INDUSTRY_FLOW_PACKS.md`, then tell Claude Code to read and execute it.
It reports after Part A and waits for your OK before building.

---

## ADDENDUM (Dec 29): read this first; it overrides the prompt where they conflict

The codebase has changed since this spec was written. Apply these on top of every part:

1. **Existing "Flows (BETA)" module + Automations already exist.**
   - Part A must audit both: what the Flows BETA engine does today, its tables, triggers, step types and UI.
   - Then propose ONE of:
     - (a) extend the existing Flows engine to the Part B schema;
     - (b) build the Part B engine and migrate Flows BETA onto it.
   - Never two parallel engines. Recommend one with reasons, and wait for my OK.
2. **Plans (src/lib/plans/features.ts):**
   - broadcast: no automation at all, except STOP/START.
   - smart: auto-reply (greeting/menu, keyword replies, away message) + exactly ONE industry pack flow set active.
   - business/pro: all packs, all flows.
   - Enforce this in the pack apply API + the runtime (getEntitlement / can()); the UI shows the "Upgrade" lock.
3. **RBAC v2 (src/lib/auth/permissions.ts):**
   - pack apply, flow edit/toggle and template bulk submit need `automations.manage` (owner/manager);
   - staff cannot;
   - the Leads view needs `reports.view` or a new `leads.view` (owner/manager, plus staff if the leads are assigned to them). Add it to the matrix.
4. **Coexistence:**
   - businesses.mode = 'broadcast_only' → the engine runs NO flows (only STOP/START);
   - messages with source 'phone_app' or 'history' never trigger flows;
   - if the owner replied from the phone in the last N minutes (smb_message_echoes), pause automation for that contact (reuse automation_paused_until), so the bot doesn't talk over the owner.
5. **Existing tables to reuse:** leads (031) + assigned_agent_id, offers/coupons, catalog (038), audit_log, app_errors, message_templates + the status webhook, resumable upload for header images, broadcasts.
   - Don't create duplicates.
   - New tables only where nothing fits (flow_sessions, flow_scheduled_jobs are likely needed).
6. **Templates per pack:**
   - names prefixed by pack;
   - submit through the existing template submit + resumable upload;
   - status from the existing webhook;
   - 131042 / payment errors surface as the existing blocked_payment handling.
7. **Worker:** scheduled follow-ups/reminders run in the existing PM2 `watnest-worker`, not a new process. Respect the coexistence MPS clamp and assertBusinessActive (suspended businesses run nothing).
8. **Onboarding:**
   - the new-client wizard (Part H of ADMIN_CLIENT_MANAGEMENT_P0) already collects the industry;
   - after the WhatsApp connect, offer "Apply <industry> pack";
   - add a checklist item "Industry pack applied".
9. **Language:** EN + TA enabled; ml placeholders behind enabled:false (unchanged).
10. Follow the repo rules in CLAUDE.md; update docs/Phase0/STATUS.md at the end of each part.

```text
Task: INDUSTRY FLOW PACKS: a generic data-driven flow engine plus 5 industry packs.
Goal: a new business goes live with its industry automation in under 1 hour, and adding a new industry later means writing ONE config file, with no engine code changes.

GLOBAL RULES
- Do not push. Local commit only, at the end, when everything is green.
- Never print tokens, secrets or keys. Scripts must never log them.
- Short reports. Run only related tests while building; run the full suite + regression at the end.
- New DB changes go in new numbered migrations: idempotent, BEGIN/COMMIT, RLS by business_id using is_business_member, business_id NOT NULL.
- Keep the existing behaviour working. All existing tests must stay green.
- LANGUAGE RULE: do not hardcode EN/TA.
  - Use src/lib/i18n/languages.ts with [{code:'en',enabled:true},{code:'ta',enabled:true},{code:'ml',enabled:false}], extensible to kn/te/hi.
  - Every user-facing flow/template/UI string is keyed by language code. Meta template language codes are en, ta, ml.
  - The business setting "languages" is a multi-select of the enabled languages; the contact's preferred language is stored on the contact (default = the business's first language).
  - Add ml placeholders for every pack string, marked NEEDS_REVIEW.
  - A test must fail if an ENABLED language is missing any pack string.

====================================================================
PART A: AUDIT FIRST (report only, no changes; wait for my OK)
====================================================================
A1. How do the current greeting / menu / catalog / offers / demo video / coupon (#qr_tag) / "Hi again" flows work? Hardcoded or data-driven? List the files, functions and the DB tables used.
A2. What is reusable for a generic engine (the message sender, template sender, catalog sender, offer/coupon issue, leads table from migration 031, contact tags)?
A3. How is the 24-hour customer-service window tracked today?
A4. The inbound webhook pipeline order (dedupe → route by phone_number_id → store → auto-reply). Where should the engine plug in?
A5. Risks: anything that would change current behaviour when it is moved onto the engine.
Output: a short table + a proposed file plan. STOP and wait for my OK.

====================================================================
PART B: FLOW ENGINE
====================================================================
B1. Schema: src/lib/flows/schema.ts (zod-validated, exported TS types)
  flow = { key, name: i18n, description: i18n, trigger, steps: Step[], active_default: boolean }
  trigger, one of:
    - first_message          (contact's first ever inbound, or the first after 30 days of silence)
    - keyword: string[]      (case-insensitive, Tamil + English keywords, trimmed, exact or starts-with)
    - button_id: string      (interactive button/list reply id)
    - qr_tag: string         (existing #tag routing)
    - ad_referral            (Click-to-WhatsApp ad: store referral source_id/headline on the contact)
    - inactivity: { hours }  (scheduled; templates only when outside the 24h window)
  step types (each has an id):
    send_text { text: i18n }
    send_media { media_type: image|video|document, asset_key, caption: i18n }
    buttons { text: i18n, options: [{id, title: i18n, next}] }  (max 3, titles ≤ 20 chars)
    list { text: i18n, button_label: i18n, rows: [{id, title: i18n, description?: i18n, next}] }  (max 10)
    show_catalog { category?: string, next? }
    send_offer { offer_key, next? }  (reuses the existing offers/coupon issue; respects expiry and per-contact rules)
    collect_input { field, prompt: i18n, validation: text|number|date|time|phone|choice, choices?, retry_text: i18n, max_retries: 2, next }
    tag_contact { tag, next? }
    set_lead { stage?, source?, fields_from_collected: string[], next? }  (upsert into the leads table, migration 031)
    wait { minutes, next }  (delayed job, cancelled if the contact replies)
    notify_owner { text: i18n with {{collected.*}} and {{contact.*}} placeholders, next? }  (WhatsApp to the business owner's number if set; otherwise an in-app notification)
    handover_to_staff { text: i18n }  (marks the conversation "needs human", pauses automation for that contact for 12h or until staff closes)
    schedule_template { template_key, after: { hours|days } or at_collected_date_offset: { field, days: -1 }, variables_from_collected }  (follow-ups and reminders)
    goto { step_id }
    end { text?: i18n }
  Validation:
    - every next/goto target exists;
    - no unreachable steps;
    - button/list limits enforced;
    - all enabled languages present.

B2. Migration (new number):
  - business_flows (id, business_id, flow_key, pack_key, definition jsonb, version int, active bool, edited_texts jsonb, created_by, updated_at; unique business_id+flow_key)
  - flow_sessions (id, business_id, contact_id, flow_key, current_step, collected jsonb, retries int, status active|completed|handover|expired, expires_at, updated_at)
  - flow_scheduled_jobs (id, business_id, contact_id, kind wait|template, payload jsonb, run_at, status, attempts; index on run_at where status='pending')
  - contacts: add preferred_language, automation_paused_until, ad_referral jsonb (if missing)
  - business_settings / businesses: add industry, languages text[], owner_notify_phone (if missing)
  - RLS on all of them via is_business_member; the worker uses the service role server-side only.

B3. Runtime (src/lib/flows/engine.ts):
  - Plugs into the inbound pipeline after store and before the legacy auto-reply. Idempotent per wamid.
  - Order:
    1. automation_paused_until → skip;
    2. an active session expecting input/button → advance;
    3. otherwise match a trigger (priority: button_id > qr_tag > keyword > ad_referral > first_message);
    4. no match → the existing fallback (short "type MENU" reply, once per 24h, never spam).
  - "Hi"/"menu"/"start" keywords restart the main menu cleanly (fixes the "Hi again" behaviour).
  - Session expiry 24h.
  - The 24h window: free-form steps only inside the window. Outside it, use approved templates only; if the template isn't approved yet, skip and log.
  - Rate safety: max 5 outbound engine messages per contact per minute.
  - Every engine send is logged in messages with source='automation' and flow_key/step_id metadata.

B4. Scheduler:
  - Run flow_scheduled_jobs from the existing worker (PM2 "watnest-worker"); poll every 30s with SELECT … FOR UPDATE SKIP LOCKED.
  - Retry 3x with backoff, then status failed with the error stored.
  - Cancel pending wait jobs when the contact replies.

B5. Migrate the existing behaviour onto the engine:
  - Turn the current greeting/menu/catalog/offers/demo-video/qr_tag flows into a built-in "core" pack.
  - The behaviour must stay the same (except the "Hi again" fix).
  - Existing tests stay green; add tests that prove parity.

====================================================================
PART C: INDUSTRY PACKS (src/lib/packs/<key>.ts + src/lib/packs/index.ts registry)
====================================================================
Each pack contains:
- key, name, description (i18n)
- flows
- 4–6 Meta templates: name prefix by pack, EN + TA, correct category (MARKETING / UTILITY), sample values, IMAGE header from assets/templates where marked
- default offers (with expiry days)
- quick replies (6–10)
- catalog categories
- lead stages if it is a lead business
- seasonal broadcast ideas: list of { occasion, month, suggested_template_key, idea: i18n }
Asset placeholders: add simple placeholder images/PDF in assets/templates/<pack>/ (brochure.pdf, price_list.pdf, menu.jpg, etc.) that the owner replaces in the UI.

1. dress_shop
   - Main menu (list): New arrivals | Shop by category | Offers | Store location & timings | Talk to staff
   - Categories: Sarees, Kurti/Chudidar, Kids wear, Men's wear, Wedding collection
   - Category → show_catalog(category) → "Interested" button → collect_input size → collect_input colour → notify_owner → handover_to_staff
   - Customer sends a photo ("idhu irukkaa?"): image inbound with no active session → tag 'photo_enquiry' → reply "Our staff will check and reply" → handover_to_staff
   - Templates: new_arrivals (image), festival_sale (image), back_in_stock, wedding_collection_invite (image)
   - Seasonal: Pongal (Jan), Aadi sale (Jul–Aug), Deepavali (Oct/Nov), wedding season, school reopening (Jun, kids wear)

2. real_estate (lead business)
   - Triggers: first_message, qr_tag, ad_referral (store the ad source on the lead)
   - Qualify:
     1. property type (Plot / Villa / Apartment / Commercial)
     2. preferred location (list, editable)
     3. budget range (list)
     4. timeline (Now / Within 3 months / 6+ months)
     5. name
   - set_lead(stage 'New'), then send the brochure PDF + location map link, then the "Book site visit" button
   - Site visit: collect_input date → time slot (list) → set_lead(stage 'Visit booked') → notify_owner → schedule_template site_visit_reminder at date −1 day
   - Tag 'hot' when the timeline is Now.
   - Follow-ups:
     - day 2 brochure_follow_up;
     - day 7 price_offer_update;
     - both cancelled if the lead stage is Won/Lost or the contact replied.
   - Templates: new_project_launch (image), site_visit_reminder (utility), price_offer_update, brochure_follow_up
   - Lead stages: New → Contacted → Visit booked → Negotiation → Won / Lost

3. grocery
   - Main menu (list): This week's offers | Order now | Monthly kit | Delivery areas & timings | Talk to shop
   - Order:
     1. collect_input "type your items or send a photo of your list" (text or image accepted);
     2. delivery or pickup (buttons);
     3. if delivery, area (list from settings; outside the list → "we'll confirm");
     4. notify_owner with the items;
     5. reply "Order received", with the UPI ID/QR from the business settings;
     6. tag 'customer'.
   - Monthly kit: monthly_kit_reminder template on the 1st of every month to contacts tagged 'monthly_kit' (opt-in button inside the flow)
   - Templates: weekly_offers (image), order_ready (utility), monthly_kit_reminder, festival_special (image)
   - Seasonal: Pongal kit, Aadi offers, Deepavali sweets/oil, Christmas/New Year

4. restaurant_catering (lead business for catering)
   - Main menu (list): View menu | Pre-order / Takeaway | Catering enquiry | Festival specials | Location & timings
   - View menu: menu image/PDF
   - Pre-order:
     1. items text;
     2. pickup date + time;
     3. name;
     4. notify_owner;
     5. confirm text.
   - Catering:
     1. event type (Wedding / Birthday / Corporate / House function / Other);
     2. date;
     3. guest count (number);
     4. food preference (Veg / Non-veg / Both);
     5. budget per plate (list);
     6. area;
     7. name;
     then set_lead(stage 'New', source 'catering') → notify_owner → "Our team will send a quote" → tag 'catering_lead'.
     Then:
     - schedule_template catering_follow_up at day 2;
     - feedback_request 1 day after the event date.
   - Templates: festival_special (image), weekend_special (image), catering_follow_up, feedback_request (utility)
   - Lead stages: New → Quote sent → Confirmed → Completed / Lost

5. digital_marketing_agency (the agency's OWN lead flow; agency mode for managing clients is out of scope)
   - Main menu (list): Our services | See our work | Pricing | Book a free call | Talk to us
   - Services: Social media, Google/Meta ads, Website, WhatsApp automation, SEO
   - Qualify:
     1. business type;
     2. service needed;
     3. monthly budget (list);
     4. city;
     5. name;
     then set_lead → "Book a free call" → date + time slot → notify_owner → schedule call_reminder at date −1 day.
   - See our work: portfolio PDF. Pricing: a text with the starting prices (editable).
   - Follow-ups: day 2 case_study_share, day 7 free_audit_offer (cancelled on reply or Won/Lost)
   - Templates: free_audit_offer, case_study_share, call_reminder (utility), new_service_launch (image)
   - Lead stages: New → Call booked → Proposal sent → Won / Lost

====================================================================
PART D: PACK APPLY, PREVIEW, EDIT (UI)
====================================================================
D1. Page "Automation → Industry pack" (owner + platform admin):
  - pick a pack (cards with an icon + one-line description in the user's language);
  - Preview: chat simulator that runs any flow with clickable buttons and typed inputs (no WhatsApp send);
  - Apply (idempotent):
    - creates/updates business_flows, offers, quick replies, catalog categories and lead stages;
    - re-applying updates the definition but keeps the owner's edited_texts;
    - never duplicates.
  - Templates: bulk submit to Meta (using the existing template submit + resumable upload for image headers), with a status table (Pending / Approved / Rejected + reason) and a "fix and resubmit" action.
D2. Page "Automation → Flows":
  - list of the business's flows with on/off toggles;
  - edit texts per language (not the structure) with a live preview;
  - "Reset to pack default";
  - "Test on my phone" (sends the flow's first step to the owner's number).
D3. Settings fields the packs need:
  - owner_notify_phone;
  - UPI ID + QR image;
  - store address + maps link + timings;
  - delivery areas list;
  - budget/location lists for real estate (editable);
  - languages.
D4. Leads view (for the real_estate / restaurant_catering / digital_marketing_agency packs; reuse leads from migration 031):
  - Kanban or list by stage, showing the lead source (flow / ad / QR) and the collected fields;
  - click → opens the conversation;
  - change stage → cancels pending follow-ups when Won/Lost.
  - No new CRM, keep it simple.
D5. Mobile-friendly: everything usable at 375px (Step 2 rules).
D6. Platform admin can apply a pack on behalf of a client (done-with-you visit) and see "setup time" from pack apply to the first broadcast.

====================================================================
PART E: TESTS
====================================================================
- Schema: every pack validates (targets exist, limits, enabled languages complete).
- Simulator: every flow of every pack runs end-to-end with mocked inputs, including the invalid-input retry path.
- Engine:
  - trigger priority;
  - session advance;
  - handover pauses automation;
  - "Hi" restart;
  - fallback once per 24h;
  - per-wamid idempotency.
- 24h window: free-form blocked outside the window; templates used.
- Scheduler: wait cancelled on reply; follow-ups cancelled on Won/Lost; retries/backoff.
- Apply: idempotent; edited texts survive re-apply; no cross-business leak (2 businesses, 2 packs).
- Parity: the core pack reproduces the old greeting/menu/catalog/offer/qr behaviour.
- Then run the full npm test, npm run test:regression, lint, typecheck and build.

====================================================================
PART F: DOCS + REPORT
====================================================================
- docs/flows/README.md:
  - how the engine works;
  - how to add a new industry pack (a step-by-step with a copyable skeleton file);
  - how to add a language.
- docs/flows/ONBOARDING_CHECKLIST.md: a one-hour client setup visit, minute by minute (connect number → pick pack → settings → catalog upload → templates submit → contacts import → test → first broadcast).
- Report:
  - Part A findings;
  - files created/changed;
  - migration number;
  - packs + flow counts;
  - templates per pack;
  - test results;
  - anything skipped.
- Then a LOCAL commit only: "flow engine + 5 industry packs".
```
