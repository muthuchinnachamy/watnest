# Watnest status — what's done, what's next

Living doc. Update it at the end of every task — don't let it drift.

## Current state

Watnest (by homebutton.tech) is **live in production** at
https://watnest.homebutton.tech on a Hostinger VPS (Mumbai), serving
real clients. Core product (multi-business WhatsApp CRM: inbox,
broadcasts, templates, contacts, reports, admin/client management,
plans) is built and deployed. Admin onboarding today is API-only
(no in-app Embedded Signup yet). Open items 1 (webhook diagnostics)
and 2 ("Finish setup" for API-only clients) are both built, migration
057 applied, and `5a8c5a8` deployed to prod (2026-12-27). Open item 3
(Coexistence + in-app Embedded Signup) is now built behind
`ES_ENABLED=false`/`NEXT_PUBLIC_ES_ENABLED=false` (both unset = off),
pending migration 058 apply + Meta dashboard config (Part 1 of
`docs/Phase0/COEXISTENCE_EMBEDDED_SIGNUP.md`) before flipping on.

## Done (recent → older)

- **Demo pack-switcher** — new migration `063_demo_pack_switcher.sql`
  (`businesses.is_demo_number`, default FALSE) + `src/lib/flows/
  demo-switcher.ts`, wired into the webhook. Lets HomeButton's own
  demo/pilot number demo any of the 5 industry packs on request,
  found needed after testing the grocery pack live on that number and
  still getting the old saree/kurta demo flow — root cause: every
  single-flow pack triggers only on `first_message`, and the generic
  engine always lets an active run (or a contact's non-first message)
  win over trigger-matching, so a per-pack keyword could never
  interrupt an in-progress demo anyway. See `demo-switcher.ts`'s own
  header for the full reasoning.
  - Command word is **"switch" / "மாற்று"** (exact match) —
    deliberately NOT "menu" or "demo": both already reserved on this
    exact business by older features (`src/lib/leads/lead-return.ts`'s
    `DEMO_KEYWORD_RE`, and the legacy catalog demo flow's "MENU"/
    "மெனு" jump-back). Confirmed via grep before picking a word, not
    assumed.
  - Flow: "switch" → picker list of every pack currently applied
    (`business_flows`, active=true). Tap a row → no active run: start
    that pack's flow immediately; an active run exists: Yes/Cancel
    confirm first (the target pack key travels inside the Yes
    button's own id, `demo_switch_yes:<packKey>` — no extra table or
    expiry logic needed to remember what was picked between the two
    messages). Yes → `endRun` + `cancelPendingJobsForFlowRun` on the
    old run, then starts the new one via a new `startFlowRunForContact`
    (mirrors `engine.ts`'s private `startNewRun`, but takes an
    explicit flow instead of going through trigger-matching).
  - Gated entirely by `is_demo_number` (default off) — every real
    client's business is untouched; checked at the same precedence
    tier as STOP/START in the webhook, before the flow engine's own
    active-run check ever runs.
  - 10 new tests (`demo-switcher.test.ts`): picker list, no-packs
    case, direct start, confirm-required start, confirmed switch
    (old run ended + jobs cancelled), cancel (old run untouched),
    pack-no-longer-applied, unrelated replies left alone, and an
    explicit check that "menu"/"demo" are NOT treated as the switch
    command. Full suite 148 files/1568 tests green; typecheck/lint (0
    errors)/build all clean.
  - **Not yet applied anywhere** — migration 063 is local-only at the
    time of this entry, same as the rest of this feature.

- **Flow engine + industry packs — Part F (docs + final report),
  closing the whole feature** done (`docs/Phase0/
  INDUSTRY_FLOW_PACKS.md`, local commit, not pushed). New
  `docs/flows/README.md` (how the engine resolves an inbound message
  into trigger-match/session-advance/fallback/scheduling decisions;
  how to register a new pack with a copyable `IndustryPackManifest` +
  `PackDefinition` skeleton; how to add a language — one row in
  `src/lib/i18n/languages.ts`, no migration) and
  `docs/flows/ONBOARDING_CHECKLIST.md` (a one-hour setup-visit table:
  connect number → apply pack → Settings → Business fields → catalog
  → templates → contacts import → test → first broadcast — honestly
  flags that the catalog-upload step has no in-app UI yet, see below).
  Final report for the whole Parts A-F effort:
  - **Part A's finding** (no new code, an architecture decision):
    extend the existing Flows (BETA) engine
    (`flows`/`flow_nodes`/`flow_runs`, migration 010) rather than
    build a second engine or migrate onto Automations — approved and
    is what B-F are all built on.
  - **Files**: 115 files changed across Parts B-E (+12,318/-1,156
    lines; Part A was audit-only). Two new migrations:
    `061_flow_packs_engine.sql` (the engine extensions: 4 trigger
    types, 7 node types, `business_flows`, `flow_scheduled_jobs`,
    `conversations.last_customer_message_at`, `leads`/`businesses`
    additive columns) and `062_business_assets_storage.sql` (the
    `business-assets` storage bucket for Part D3's UPI QR upload).
    **Both applied to prod** (2026-12-30, confirmed via a direct
    schema query — the CLI's own `supabase_migrations` tracking table
    on the linked prod project still shows 047-062 as "pending" even
    for migrations already known to be live, e.g. 057/058, so that
    tracking table is not reliable here and a direct schema check was
    used instead). Not yet applied to a separate dev project, and
    nothing in this feature was pushed to the `watnest` remote, per
    standing instruction.
  - **5 packs, 7 flows total**: `dress_shop` (1 flow), `real_estate`
    (3: first-message, QR, ad), `grocery` (1), `restaurant_catering`
    (1), `digital_marketing_agency` (1). 3 of the 5 are
    `isLeadBusiness` packs feeding the Part D4 leads view
    (`real_estate`, `restaurant_catering`, `digital_marketing_agency`).
  - **Templates**: 4 per pack, 20 total — all submittable via each
    pack's "Submit all"/"Fix and resubmit" UI (Part D1).
  - **Tests**: 147 files / 1558 tests green; `npm run typecheck`,
    `npm run lint` (0 errors) and `npm run build` all clean.
    `npm run test:regression`'s A9/A10 fail against the dev Supabase
    project for a pre-existing, already-documented reason (migration
    058 not applied there) — unrelated to this feature.
  - **Skipped / flagged, not silently fixed**:
    - No in-app product-catalog management UI exists anywhere in the
      codebase (confirmed by grep — `product_categories`/`products`
      have no page or API route) — `show_catalog` nodes work once
      products exist, but nothing in this feature adds a way to add
      them. Out of scope for this task; flagged in the onboarding
      checklist rather than worked around.
    - `qr_tag`/`ad_referral` triggers exist in the pack schema but
      aren't wired into the webhook's plain-text entry point
      (pre-existing Part C gap, confirmed again this session via
      `trigger-matching.test.ts`).
    - No automatic "send a template instead" fallback when the 24h
      service window is closed for an ordinary in-flow auto-advance
      send — only the `wait`-job resumption path checks the window at
      all (throws rather than substituting).
    - `send_offer` always issues the one `consent_settings` coupon
      regardless of `offer_key` — a pack's `defaultOffers` are
      informational copy, not yet wired to distinct real offers.
    - Full nested catalog-browsing parity with the old demo flow
      (per-product Interested/Hold/Ask-details inside the chat) is a
      deliberate non-goal of the generic `show_catalog` node
      (`node-handlers-catalog.ts`'s own header).

- **Flow engine + industry packs — Part E (tests)** done
  (`docs/Phase0/INDUSTRY_FLOW_PACKS.md`, local commit, not pushed).
  Went through every bullet of Part E's own checklist and either
  confirmed existing coverage or added the real gap — not a blanket
  re-test of everything already covered by D1-D6's own inline tests:
  - **Schema** (every pack validates): already covered —
    `src/lib/packs/index.test.ts` loops `listPacks()` and validates
    every one. No new test needed.
  - **Simulator, every flow of every pack**: new —
    `src/lib/packs/preview-simulator-packs.test.ts` (+14 tests) drives
    every real pack's every flow, in both languages, from entry to a
    terminal step or a detected menu-loop cycle (grocery/restaurant/
    DM-agency's main menus intentionally loop back to themselves —
    first discovered by this test naively hanging at MAX_STEPS before
    the cycle-detection was added). The literal "including the
    invalid-input retry path" half doesn't apply to this module —
    `resumeSimulation`'s `collect_input` branch never validates or
    branches on input (it's a chat preview, not a validator); that
    retry path is real-engine-only, covered below instead.
  - **Engine** (trigger priority; session advance; handover pause;
    "Hi" restart; fallback once/24h; per-wamid idempotency): new —
    `src/lib/flows/trigger-matching.test.ts` (+7) and
    `src/lib/flows/engine.test.ts` (+9, mocking every sibling module
    as a spy — see its own header). Covers handover pause, per-wamid
    idempotency, session advance (both collect_input capture and a
    fresh run start), wait-cancelled-on-reply, and collect_input
    max_retries exhaustion → handoff. **"Trigger priority" turned out
    not to match the spec's own idealized tier order** (button_id >
    qr_tag > keyword > ad_referral > first_message, from this same
    doc's B3) — qr_tag/ad_referral aren't wired into plain-text entry
    at all (Part C, undone), and among keyword/first_inbound_message
    flows it's creation-order-first-match, not a type tier; the test
    documents the real behavior. **"'Hi' restart" and "fallback once
    per 24h" are legacy hand-built-flow/automations-engine concepts**
    already covered by `webhook/route.test.ts` for that flow — the
    generic pack engine has no mid-run "Hi" restart (a reply during an
    active run always goes through `handleReplyForActiveRun`, never
    back through trigger matching) and uses `reprompt_count`
    (`fallback.test.ts`), not a wall-clock throttle; not re-tested
    here since the behavior these words describe isn't this engine's.
  - **24h window**: already covered where it's actually implemented —
    `service-window.test.ts` (the predicate) and
    `scheduled-jobs.test.ts` (the one enforcement point, the `wait`-
    job resume path). **No automatic "use a template instead"
    fallback exists anywhere in the generic engine** — ordinary in-
    flow auto-advance sends have no window check at all, a gap
    `scheduled-jobs.ts`'s own header already flagged, not solved by
    this pass (would be new product behavior, not a test).
  - **Scheduler**: wait-cancelled-on-reply and retries/backoff already
    covered; follow-ups-cancelled-on-Won/Lost is Part D4's own new
    coverage (`leads/[id]/route.test.ts`, `scheduled-jobs.test.ts`).
  - **Apply**: idempotent and edited-texts-survive already covered;
    new — added a no-cross-business-leak case to
    `apply-pack.test.ts` (2 businesses, 2 different packs): separate
    `flows`/`business_flows` rows, a tag scoped to only the business
    that used it, and one business's edited text never reaching the
    other's compiled `flow_nodes` on re-apply.
  - **Parity**: new — `src/lib/packs/dress-shop-parity.test.ts` (+5),
    structural only (greeting → menu → catalog/offer/store-info/
    staff-handoff branches), against `dress_shop` as the "core pack."
    Full nested catalog browsing stays a documented non-goal
    (`node-handlers-catalog.ts`'s own header); QR opt-in isn't pack-
    specific (shared `consent_settings.qr_tag` infra), so neither is
    retested here.
  - Full suite: 147 files / 1558 tests green. `npm run typecheck` and
    `npm run lint` clean (0 errors). `npm run build` exit 0.
    `npm run test:regression`'s A9/A10 fail against the dev Supabase
    project — **pre-existing, already documented** (STATUS.md's open
    item 3: migration 058 not yet applied there), unrelated to any
    Part D/E work this session.

- **Flow engine + industry packs — Part D6 (admin apply-on-behalf +
  setup-time) — Part D now fully done (D1-D6)** (`docs/Phase0/
  INDUSTRY_FLOW_PACKS.md`, local commit, not pushed). Admin →
  Businesses → a business now has an "Industry pack" card
  (`PackApplyPanel`): pick a pack, click Apply, done — reuses the
  owner-facing `POST /api/packs/[key]/apply` exactly as-is (it
  already accepts a `businessId` and `requireAction`'s platform-admin
  short-circuit already let an admin through) — no separate admin-
  only apply endpoint needed.
  - **Setup-time metric**: hours from pack-applied to first *sent*
    broadcast, shown in the same card. `src/lib/packs/setup-time.ts`
    (+4 tests) reads it from two tables that already carry it — no
    new column: the earliest `audit_log` row with
    `action='pack_applied'` for the business (the apply route already
    writes one), and the earliest `broadcasts` row with
    `status='sent'`. A sent broadcast dated *before* the pack was
    applied (e.g. on the legacy single-account flow) doesn't count.
  - `GET /api/admin/businesses/[id]/setup-time` (+3 route tests):
    platform-admin-only, same `isPlatformAdminEmail` convention as
    the sibling `checklist` admin route.
  - Full suite: 143 files / 1522 tests green; typecheck/lint/build
    clean.
  - **Not built**: a persisted "setup visit" record (who did the
    visit, when, notes) — D6's spec just says "apply a pack on behalf
    of a client," which the reused endpoint already does; a dedicated
    visit log would be new scope beyond what Part D's own line asks
    for, and the business's own `audit_log` `pack_applied` row already
    captures who/when for free.

- **Flow engine + industry packs — Part D5 (375px pass)** done
  (`docs/Phase0/INDUSTRY_FLOW_PACKS.md`, local commit, not pushed).
  Static audit (no dev server per CLAUDE.md — reasoned from the
  Tailwind classes, not a live browser check) of every D1-D4 page for
  375px-width breakage: grep for fixed-pixel widths, hardcoded
  multi-column grids with no responsive prefix, and `justify-between`
  rows with no wrap. D1-D3 were already built on the `grid-cols-1
  sm:/lg:` and `min-w-0`+`truncate` conventions and needed no change.
  - **One real fix**: `template-submit-panel.tsx`'s header (title +
    "Fix and resubmit (N)"/"Submit all" buttons) was a bare
    `justify-between` with no wrap — at 375px the two buttons and the
    title text don't fit on one line. Added `flex-wrap` to both the
    header row and the button group, matching the pack detail page's
    own header, which already used this pattern.
  - Typecheck/lint/full suite (141 files / 1515 tests)/build all
    clean after the fix.
  - **Known gap, explicitly not touched**: the Settings page's
    `TabsList` (12 tabs after Part D3's new "Business" tab) has no
    overflow handling and can overflow at 375px — but this is
    pre-existing (11 tabs already overflowed before D3 added a
    12th), affects every tab not just the new one, and fixing it
    would mean changing the shared Settings page shell under time
    pressure rather than a Part D industry-pack page. Flagged here,
    not fixed, same as the sidebar's `pathname.startsWith` active-
    state collision flagged in D1.

- **Flow engine + industry packs — Part D4 (leads view)** done
  (`docs/Phase0/INDUSTRY_FLOW_PACKS.md`, local commit, not pushed).
  New `/leads` page: a column-per-stage board for the three pack
  that write to `leads` (`real_estate`/`restaurant_catering`/
  `digital_marketing_agency` — `IndustryPackManifest.isLeadBusiness`,
  via `set_lead` steps already built in Part B/C). Scoped to pack
  leads only (`pack_key IS NOT NULL`) — Watnest's own sales-pipeline
  leads (migration 031, Demo business only) are never touched by this
  page or its API.
  - `GET /api/leads` (+9 route tests): lists the business's pack
    leads, resolving each one's conversation via its own
    `flow_run_id` (not a fresh contact lookup — a lead always has
    exactly the one run that created it). `PATCH /api/leads/[id]`
    (+7 route tests): changes `pack_stage`; ownership-checked like
    every other business-scoped route.
  - **The flagged Part C gap — "nothing cancels a pending
    `schedule_template` follow-up on a lead's stage change" — is
    fixed here.** `src/lib/flows/scheduled-jobs.ts` gained
    `cancelPendingJobsForFlowRun` (+1 test), generalizing the
    cancel-on-reply logic engine.ts already had for `wait` jobs (now
    refactored to call the same helper — no behavior change there).
    The `PATCH` route calls it whenever the new stage is terminal
    (`src/lib/packs/lead-stages.ts`'s `isTerminalLeadStage`: "Won",
    "Lost", "Completed" — the exact strings all three packs'
    `leadStages` lists already use, +4 tests). Scoped to just that
    lead's own flow run — deliberately narrower than "cancel every
    pending job on any reply," which would be a webhook-level
    behavior change affecting every business, not this task.
  - Stage columns come from the pack's own `leadStages` list
    (`GET /api/packs/[key]`) when reachable, else a small fallback
    list — the page still renders if a manifest 404s.
  - Full suite: 141 files / 1515 tests green; typecheck/lint/build
    clean.
  - **Known gap, deliberately not built here**: the board uses a
    `<Select>` per card to change stage, not drag-and-drop — same
    pragmatic choice as D1/D2's UI, consistent with "no ad-hoc new
    interaction patterns under time pressure." The existing
    `/pipelines` page's drag-and-drop `PipelineBoard` component is a
    different table (`deals`) entirely and wasn't reused or extended.

- **Flow engine + industry packs — Part D3 (Settings fields the packs
  need)** done (`docs/Phase0/INDUSTRY_FLOW_PACKS.md`, local commit,
  not pushed; new migration `062_business_assets_storage.sql`,
  **applied to prod** 2026-12-30, same as 061). New Settings → Business
  tab: owner_notify_phone, languages, UPI ID + QR image upload, store
  address/maps link/timings, delivery areas, real-estate budget/
  location lists.
  - Only the QR **image** needed new storage (migration 062's
    `business-assets` bucket, mirroring `product-images` exactly).
    Everything else lives in `businesses.pack_settings` (migration
    061's JSONB column — added back in Part B specifically for this,
    confirmed nothing else writes to it yet, so a full-replace save
    is safe) plus the pre-existing `owner_notify_phone`/`languages`
    columns — **no new migration needed for the text fields**.
  - `src/lib/business/pack-settings.ts` (+10 tests): load/validate/
    save, mirroring `src/lib/business/offers.ts`'s shape. Validates
    the phone as E.164, rejects a disabled/unknown language code, and
    rejects a maps link that isn't a URL.
  - `GET/POST /api/business/pack-settings` (+8 route tests): same
    convention as `/api/business/offers` (query-param businessId on
    GET, body businessId on POST, `business.settings` action).
  - `BusinessPackSettingsPanel`: one combined card (not its own sub-
    tab) since these are low-traffic, rarely-changed fields; the QR
    upload reuses `profile-form.tsx`'s direct-to-Supabase-Storage
    pattern verbatim, just against the new bucket/path.
  - Full suite: 138 files / 1498 tests green; typecheck/lint/build
    clean.
  - **Known gaps, deliberately deferred**: D2's "Test on my phone"
    can now actually work once an owner fills in owner_notify_phone
    here — but nothing in the real_estate/grocery/etc. pack flows has
    been wired to actually *read* `pack_settings`' delivery-areas/
    budget/location lists yet (their `collect_input` steps still use
    the fixed choice lists authored in Part C) — that's flow-content
    work, not a Settings-form task, and stays a known gap until a
    pack is updated to read these at apply/compile time. Saving
    `pack_settings` fully replaces it (no merge) — safe today since
    nothing else uses that column, but would need to change to a
    merge the moment a second feature starts writing to it.

- **Flow engine + industry packs — Part D2 (flow list/toggle/edit-
  texts/reset/test)** done (`docs/Phase0/INDUSTRY_FLOW_PACKS.md`,
  local commit, not pushed). New page `/automations/flows` lists
  `business_flows` (distinct from the hand-built Flows-BETA builder
  at `/flows` — not every `flows` row has a `business_flows` row,
  but every `business_flows` row has a `flows` row) with an on/off
  `Switch` (optimistic, `automations/page.tsx`'s convention) and an
  "Edit text" sheet (reuses D1's `ChatSimulator` for the live
  preview — one source of truth for both).
  - **Found and fixed a real bug before D2 could work at all**: D1's
    apply route reset every flow to `flow.active_default` on every
    re-apply, which would have silently re-enabled a flow the owner
    had just toggled off the moment they re-applied the pack (e.g.
    after a template got rejected and they hit "Apply" again). Fixed
    by looking up the existing `business_flows.active` first and
    preserving it across a re-apply — same pattern `edited_texts`
    already used. Also discovered trigger-matching only ever reads
    `flows.status`, never `business_flows.active` — so the toggle
    route flips both together, not just the one that "looks right."
  - `src/lib/packs/editable-fields.ts` (+8 tests): maps a pack step's
    OVERRIDABLE_TEXT_KEYS-eligible field(s) using the *compiled*
    config field name (collect_input's `prompt` → `prompt_text`,
    matching apply-pack.ts/compile-pack-step.ts exactly) — button/
    list-row titles aren't included since they're nested, not a
    top-level config key, so editing them would be a structure edit.
  - `PATCH /api/business-flows/[id]/texts` (+4 tests): merges the
    override into `business_flows.edited_texts` AND patches the live
    `flow_nodes.config` directly, so an edit takes effect immediately
    without a re-apply.
  - `POST /api/business-flows/[id]/reset` (+5 tests): clears given (or
    all) override keys, then re-applies via the same `applyPackFlow`
    D1 uses — reuses the tested pipeline instead of recomputing
    default text here.
  - `POST /api/business-flows/[id]/test` (+5 tests): sends the entry
    node's text directly to `businesses.owner_notify_phone`
    (migration 061) via `sendTextMessage`, bypassing the engine
    entirely (no flow_run/contact) since it's a one-off send.
  - Full suite: 136 files / 1480 tests green; typecheck/lint/build
    clean.
  - **Known gap, deliberately not fixed**: an override is still ONE
    value for every language (apply-pack.ts's model, not changed
    here) — editing in English silently replaces the Tamil text too.
    Fixing this for real needs `edited_texts` keyed per-language
    (`<nodeKey>.<field>.<lang>`), which is a behavior change to
    already-shipped Part B code, not a D2 UI task; the editor sheet
    only shows one language's box at a time and says saving replaces
    every language, so the behavior is visible, not hidden. `owner_
    notify_phone` (D3 Settings) still isn't editable anywhere in the
    UI — "Test on my phone" 400s with a clear message until it is.

- **Flow engine + industry packs — Part D1 (pack apply/preview/submit
  UI)** done (`docs/Phase0/INDUSTRY_FLOW_PACKS.md`, local commit, not
  pushed). New page `/automations/packs` (picker, reusing the
  `flows/page.tsx` grid convention) → `/automations/packs/[key]`
  (chat-simulator preview, idempotent Apply, bulk Meta template
  submit with a per-template-per-language status table + "fix and
  resubmit"). Nav entry added in `sidebar.tsx`.
  - `src/lib/packs/preview-simulator.ts` (+12 tests): pure, DB-free,
    no-network walk of a pack's own `PackFlow` step list (not the
    compiled `flow_nodes` rows) — auto-advances send_text/send_media/
    send_offer/tag_contact/set_lead/wait/notify_owner/
    schedule_template/goto in one call, stopping at buttons/list/
    collect_input (interactive) or end/handover_to_staff (terminal).
    Safe to import client-side; the chat UI (`chat-simulator.tsx`)
    runs it entirely in the browser, no preview API route needed.
  - `POST /api/packs/[key]/apply` (+6 route tests): runs every pack
    flow through the existing `applyPackFlow` (idempotent per
    business_id+flow_key) and upserts `product_categories` for the
    pack's `catalogCategories`. **Offers, quick replies and lead
    stages are deliberately NOT provisioned into any table** — there
    is no `offers`/`quick_replies` table in the schema at all;
    `send_offer` already issues the business's single
    `consent_settings` coupon regardless of `offer_key` (Part B/C's
    existing single-coupon-per-contact design, already agreed as
    fine for v1), and lead stages are free text on `leads.pack_stage`
    (migration 061) needing no master list. `defaultOffers`/
    `quickReplies` stay pure preview/display metadata for now. Also
    stamps `businesses.industry = pack.key` on apply.
  - `src/lib/packs/submit-templates.ts` (+4 tests) +
    `POST /api/packs/[key]/templates/submit` (+6 route tests): loops
    one `createCustomTemplate` call per template × declared language
    (Meta templates are per-language) — the exact existing single-
    template submit path (resumable header-media upload included),
    not a second implementation. A template's image/document header
    comes from the pack's own placeholder file under
    `assets/templates/<pack>/` — **the owner must replace these with
    real art before relying on the result in production**; submitting
    the committed placeholders as-is will get real templates rejected
    or approved with throwaway art.
  - Full suite: 130 files / 1448 tests green; typecheck/lint/build
    clean.
  - **Known gaps, deliberately deferred**: no plan/entitlement gating
    on Apply (applies every flow at `active_default`, ungated — Part
    B's apply-pack.ts docstring calls this "the caller's job," not
    decided yet); D2 (flow list/toggle/edit-texts/reset-to-default/
    test-on-my-phone), D3 (new Settings fields the packs assume —
    owner_notify_phone, UPI, store address, delivery areas, real-
    estate budget/location lists), D4 (leads kanban), D5 (375px pass)
    and D6 (admin apply-on-behalf-of + setup-time tracking) are not
    started. The sidebar's generic `pathname.startsWith(item.href)`
    active-state check means "Automations" and the new "Industry
    packs" both highlight while on `/automations/packs/*` — cosmetic,
    not fixed (would need touching shared nav-matching logic used by
    every other item). **T11 (premium UI redesign,
    `docs/Phase0/T11_PREMIUM_UI.md`) hasn't run yet** — these new
    pages use the pre-T11 shadcn/dark-slate convention surveyed from
    `flows/page.tsx`/`automations/page.tsx`, and will need a T11 pass
    later same as every other page.

- **Flow engine + industry packs — Part C (5 industry packs)** done
  (`docs/Phase0/INDUSTRY_FLOW_PACKS.md`). `src/lib/packs/types.ts`
  wraps a flow-engine `PackDefinition` (Part B) with the non-flow
  metadata Part C asks for (`templates`/`defaultOffers`/
  `quickReplies`/`catalogCategories`/`leadStages`/`seasonalIdeas`/
  `assetPlaceholders`) — nothing here is read by the engine itself;
  it's what Part D's apply/preview UI will consume to provision
  offers/quick-replies/catalog/lead-stage rows and bulk-submit
  templates to Meta. `src/lib/packs/index.ts` registers the 5:
  `dress_shop`, `real_estate` (3 flows — first_message/qr_tag/
  ad_referral, decision 4's triggers used here, not re-wired directly
  into the webhook since a flow's own entry trigger already covers
  it), `grocery`, `restaurant_catering`, `digital_marketing_agency`
  (the last 3 are lead businesses: `real_estate`,
  `restaurant_catering`'s catering side, `digital_marketing_agency`).
  Placeholder assets (tiny real PNG/PDF stand-ins) under
  `assets/templates/<pack>/`, per the spec's literal layout.
  Tests: `src/lib/packs/index.test.ts` (56) validates every pack's
  shape/language-coverage/asset-references; `apply-integration.test.ts`
  (7) actually runs every flow through the real `applyPackFlow`
  pipeline (fake DB) including a re-apply idempotency check — full
  suite 124 files/1414 tests green, typecheck/lint/build clean.
  **Known gaps, flagged not silently dropped** (none block Part D,
  all are either pack-DSL limits already flagged in Part B, or
  genuinely new Part D/engine work):
  - `show_catalog` v1's flat single-level list (already flagged in
    Part B) means "tap a category → see its products → tap a
    product → Interested" collapses into one generic "interested in
    something you saw?" prompt per pack, not per-product branching.
  - `pack-schema.ts`'s step vocabulary has no condition/branch step
    (unlike the hand-built engine's own `condition` node type) — so
    "tag 'hot' when timeline is Now" (real_estate) isn't expressible;
    the value is still captured as a lead field, just not auto-tagged.
  - dress_shop's "customer sends a photo with no active session →
    tag + reply + handoff" needs an image-kind entry trigger —
    `findEntryFlow` only matches text/button_id today.
  - `schedule_template` jobs (day-2/day-7 follow-ups, visit/call
    reminders) aren't cancelled on a later customer reply the way a
    `wait` node's job is, and nothing cancels them on a lead stage
    change to Won/Lost yet — that's Part D4's job ("change stage →
    cancels pending follow-ups"); the "replied" half belongs with it
    too (one shared cancellation helper), not duplicated per-pack.
  - Per-business editable location/budget/delivery-area lists and
    UPI ID/QR (Part D3 settings) aren't wired — packs use fixed
    choice lists / free-text prompts as v1 defaults.
  - grocery's "photo of shopping list" isn't accepted by
    `collect_input` (text-only validation); its monthly-kit reminder
    needs a recurring-broadcast primitive (run on the 1st of every
    month for every tagged contact) that doesn't exist yet —
    `flow_scheduled_jobs` only schedules relative to one flow run.
  - `restaurant_catering`'s catering lead is recorded with
    `lead_source: 'flow'`, not `'catering'` — the CHECK on
    `leads.lead_source` (migration 061) only allows
    `flow`/`ad`/`qr`/`manual`; widening it felt out of
    place for Part C's data-only scope. The `catering_lead` tag is
    what actually distinguishes it from a pre-order.
  - `send_media`'s `asset_key` still isn't resolved to a real
    sendable URL anywhere (flagged in Part B too) — the placeholder
    files under `assets/templates/` aren't uploaded/servable yet.

- **Flow engine + industry packs — post-Part-B cleanup + precedence
  fix** (3 decisions agreed after Part B shipped, each its own local
  commit, not pushed yet):
  1. Part B's commit itself (`23efccc`) is the checkpoint below.
  2. `flows/engine.ts` (~1360 lines after Part B) split into 7 focused
     modules — `engine-pure.ts`, `trigger-matching.ts`,
     `session-store.ts`, `node-executors.ts`, `advance-loop.ts`,
     `reply-fallback.ts`, `wait-scheduler.ts` — each under 400 lines;
     `engine.ts` itself is now the 393-line orchestrator
     (dispatchInboundToFlows/handleReplyForActiveRun/startNewRun). No
     behavior change — full suite green before and after (`db7a2d0`).
  3. **Precedence fix**: the webhook (`route.ts`) now calls
     `dispatchInboundToFlows` BEFORE the legacy hardcoded
     greeting/catalog-MENU/QR-opt-in auto-replies, not after — at most
     one responder per inbound. If a flow consumes the message
     (active run OR a matching entry trigger), the legacy handlers
     below never run; relationship-level automation triggers
     (`new_contact_created`/`first_inbound_message`) still fire,
     content-level ones (`new_message_received`/`keyword_match`)
     don't — same suppression semantics as before, just evaluated
     earlier. STOP **and START** are excluded from this check (reserved
     commands, must never be shadowed by a client's own flow trigger).
     This also fixes a latent bug: a customer mid-flow who typed a
     greeting-like word ("hi"/"menu") used to hit the legacy
     greeting/catalog check first regardless of their active run.
     5 new tests in `route.test.ts`'s new "flow precedence" describe
     block; the existing suite's `dispatchInboundToFlows` mock default
     flipped from `consumed:true` to `consumed:false` (it was only
     ever safe as `true` because of the OLD call order — every
     existing test simulates "this business has no flows", which is
     `consumed:false`) — 4 pre-existing count/call assertions updated
     to match, none of their actual behavioral assertions changed.
  - **Still not wired**: `qr_tag`/`ad_referral` trigger matching
    itself (decision 4, explicitly deferred to Part C — `OFFERS
    #<tag>` still can't be *matched* by a flow yet, only pre-empted by
    one if a flow already has an active run or a keyword/button_id/
    first_inbound_message trigger).
  - Migration `061` **applied to prod** (2026-12-30, confirmed via a
    direct schema query — `business_flows`/`flow_scheduled_jobs`
    tables and the `leads.pack_key`/`businesses.pack_settings`
    columns all exist). Not yet applied anywhere else.

- **Flow engine + industry packs — Part A (audit) + Part B (engine
  extensions)** done (`docs/Phase0/INDUSTRY_FLOW_PACKS.md`). Part A
  recommended **extending** the existing Flows (BETA) engine
  (`flows`/`flow_nodes`/`flow_runs`/`flow_run_events`, migration 010)
  rather than a second engine or migrating onto Automations — approved.
  Part B, on top of it:
  - New migration `061_flow_packs_engine.sql` (**applied to prod**,
    2026-12-30): widens the
    `flows`/`flow_nodes` type CHECKs for 4 new trigger types
    (`button_id`/`qr_tag`/`ad_referral`/`inactivity`) and 7 new node
    types (`send_media`/`show_catalog`/`send_offer`/`set_lead`/`wait`/
    `notify_owner`/`schedule_template`); new `business_flows` (pack
    provenance only — re-applying a pack updates the same `flows`/
    `flow_nodes` rows in place, never a duplicate graph) and
    `flow_scheduled_jobs` (delayed `wait`/`schedule_template` jobs)
    tables; `conversations.last_customer_message_at` + trigger (closes
    Part A's finding that the 24h customer-service window was never
    tracked — `src/lib/flows/service-window.ts`); additive columns on
    `leads` (`pack_key`/`pack_stage`/`lead_source`/`qualification`/
    `flow_run_id`) and `businesses` (`industry`/`languages`/
    `owner_notify_phone`/`pack_settings`) — none of Watnest's own
    sales-pipeline columns/CHECKs touched.
  - `src/lib/i18n/languages.ts`: en+ta enabled, ml placeholder
    (`enabled:false`); `resolveI18nText` passes a plain string through
    unchanged, so every `string → string | I18nText` type widening in
    `flows/types.ts` is backward-compatible by construction for
    existing hand-built flows.
  - Pack-authoring DSL (`flows/pack-schema.ts`, zod) → validated
    (`pack-validate.ts`: reachability + per-enabled-language text
    coverage) → compiled (`compile-pack-step.ts`) → applied
    (`apply-pack.ts`, idempotent upsert into `business_flows`/`flows`/
    `flow_nodes`, re-apply preserves an owner's `edited_texts`
    overrides on top).
  - `engine.ts` wired: the 7 new node executors live in
    `node-handlers.ts`/`node-handlers-catalog.ts` (kept out of
    `engine.ts` for size); `button_id` trigger matching; a per-contact
    `bot_paused_until` gate (existing column, now used generically —
    also set 12h by any handoff, hand-built or pack); per-node
    `collect_input` validation/retry override; a `wait` node that a
    customer reply cancels and immediately advances. `send_message`/
    `collect_input`/buttons/list sends now resolve `I18nText` fields,
    free for existing plain-string flows.
  - `scheduled-jobs.ts` + `POST /api/cron/flow-jobs` (added to
    `scripts/ops/setup-cron.sql` + `supabase/bootstrap.md`, `* * * *
    *`) drains `flow_scheduled_jobs`: `wait` resumes the run (skips
    cleanly, doesn't crash-send, if the 24h window has lapsed by then —
    full window-awareness on every ordinary send is a known gap, not
    done); `schedule_template` sends via the existing approved-template
    path.
  - `meta-api.ts` gained `sendDocumentMessage` (no doc-sending existed
    before); both engines' senders now tag `messages.source =
    'automation'` (previously always defaulted to `'api'` — a real,
    zero-blast-radius gap fix, confirmed nothing else reads that column
    yet).
  - Tests: 87 passing in `src/lib/flows` (was 52), full project
    typecheck/lint clean. **Known gaps, flagged not silently dropped:**
    `send_offer` only supports one coupon per contact (no multi-offer
    table yet); `show_catalog` v1 is one flat list, no nested
    browsing/pagination; `qr_tag`/`ad_referral` triggers aren't wired
    into the webhook route yet (deferred to whichever Part C pack needs
    them); `engine.ts` grew to ~1360 lines, past the ~400-line guidance
    — since split into focused modules, see the entry above.
  - **Not started**: Part B5, migrating the existing hardcoded
    greeting/menu/catalog/offer/qr_tag behavior onto the engine as a
    "core" pack — flagged in Part A as higher-risk (touches the
    production webhook for real paying clients) and deliberately held
    back for explicit parity testing rather than folded in here; Parts
    C (5 industry packs), D (apply/preview/edit UI + leads view), E
    (dedicated tests), F (docs + final local commit).
  - No commit made yet (local-commit-only, at the very end, once C–F
    are also green, per the task's own rule).
- **Deals: INR everywhere** — dashboard's "Open deals value" stat and
  the pipeline board/cards/analytics/contact-detail deal lists were
  formatting in USD (`Intl.NumberFormat` hardcoded to `currency:
  'USD'`), while reports already used ₹ — same product, two
  currencies on screen. WACRM is India-only (E.164 +91 numbers,
  Indian shops), so deals never actually supported billing in another
  currency; removed the dead multi-currency selector from the deal
  form (`deal-form.tsx` — was USD/EUR/GBP, deals are always INR now)
  and switched every deal-value formatter to `Intl.NumberFormat
  ('en-IN', { currency: 'INR' })` / a ₹ prefix (`dashboard/page.tsx`,
  `pipeline-board.tsx`, `deal-card.tsx`, `pipeline-analytics.tsx`,
  `contact-detail-view.tsx`, `contact-sidebar.tsx`). Migration
  `060_deals_currency_inr.sql`: `deals.currency` default flipped from
  `'USD'` to `'INR'` and backfills any existing non-INR rows (that
  default was never an intentional user choice — nothing in the app
  lets a shop actually charge in another currency). `deals.currency`
  column kept (still read by the DB row/type) even though the UI no
  longer offers a choice, in case a future need for it reappears.
- **RBAC v2 (owner/manager/staff)** — migration `059_rbac_v2.sql` adds
  `manager` to the role CHECKs (`business_users`, `business_invites`)
  and `businesses.staff_see_all_chats` (default true); RLS unchanged
  (still membership-only via `is_business_member`), role enforcement
  moved into the app layer. Single permission matrix:
  `src/lib/auth/permissions.ts`'s `can(role, action, options?)` —
  owner = all; manager = all except `billing.manage`,
  `whatsapp.connect`, `team.manage_all` (manager can add/remove staff
  only, never touch/promote owners or managers); staff = inbox reply,
  contacts view/write, draft broadcasts, redeem coupons, plus
  `inbox.view_all` only when `staff_see_all_chats` is true.
  Enforced server-side via two new helpers in `src/lib/business/
  access.ts` (`requireBusinessRoleAccess`, `requireAction`) and
  `staff-access.ts`'s `requireBusinessRole` — replacing the old
  owner-only `requireBusinessAccess`/`requireOwnBusiness` calls in
  staff/offers/reports/templates(create,create-standard,sync)/plan/
  broadcast-send; `whatsapp.connect` routes (whatsapp-accounts,
  connect, embedded-signup) were already owner-only and left as-is.
  Added new API routes that didn't exist before (contacts had none):
  `POST /api/contacts/import`, `GET /api/contacts/export`,
  `DELETE /api/contacts/[id]` (all role-gated), plus
  `PATCH /api/business/settings` for the `staff_see_all_chats` toggle.
  Inbox assignment visibility (`staff_see_all_chats=false` restricts a
  staff viewer to conversations assigned to them or unassigned) reuses
  the existing `conversations.assigned_agent_id` column/UI (no new
  column) — filter logic lives in `src/lib/inbox/visibility.ts`
  (`buildAssignmentVisibilityFilter`, unit-tested), applied client-side
  in `conversation-list.tsx`'s initial fetch; note realtime hydration
  of a newly-arrived/updated conversation in `inbox/page.tsx` does NOT
  re-apply this filter yet — a staff viewer with the setting off could
  still see an unrelated conversation surface via realtime, a known gap
  for a follow-up. Team panel (`team-panel.tsx`) updated: role
  dropdown owner/manager/staff, invite-role selector (owner only),
  manager's roster rows limited to staff targets with a plain badge
  instead of a picker (manager can't promote), always-≥1-owner guard
  widened to block demoting the last owner to manager too, and the new
  `staff_see_all_chats` switch. `billing.manage` has no API route yet —
  there's no business-level billing endpoint in the app today, so
  nothing to gate; noted for whenever billing lands. Full test suite
  (117 files / 1311 tests), lint, typecheck and build all green.
- **Prod deploy kit + ops kit** — `docs/DEPLOY_VPS.md`, `docs/OPS_SETUP.md`,
  `scripts/ops/{backup-db,healthcheck,restore-test,setup-cron}.sh`,
  `deploy/update.sh`, `deploy/ecosystem.config.js` (PM2: `watnest-app`,
  `watnest-worker`).
- **SMTP + email templates** — real SMTP for Supabase Auth emails
  (was rate-limited built-in mailer); invite/reset-password templates
  fixed (logo, `{{ .SiteURL }}/auth/confirm?token_hash=...` instead of
  `{{ .ConfirmationURL }}` to avoid the PKCE-cookie/redirect-allow-list
  issue on cross-device opens).
- **Template status webhook** — `message_template_status_update` /
  `message_template_quality_update` handled.
- **Quick fixes** — `tsx` runner, `scripts/check-env.ts`, legacy
  `whatsapp_config` tab gated behind `LEGACY_WHATSAPP_CONFIG`, signup
  gate, `npm audit` runtime fixes, `deploy/update.sh`.
- **Opt-in QR** now reads `whatsapp_accounts` (was reading the legacy
  single-config table).
- **ADMIN_CLIENT_MANAGEMENT_P0** (Parts A–H, spec in
  `ADMIN_CLIENT_MANAGEMENT_P0.md`): business lifecycle (trial/active/
  suspended/archived), team management (remove/role-change/resend-
  invite/revoke, last-owner guard), plans (broadcast/smart/business/pro,
  `plan_overrides`, enforcement) + Settings→Plan, Sentry + `app_errors`
  + Admin→Errors page, audit log coverage + admin dashboard, read-only
  "Open as support" view + debug panel, new-client wizard + onboarding
  checklist + first-login welcome screen + copy-paste WhatsApp share
  message.
- **Share-with-client onboarding message fixed** — correct wording,
  varies by `connection_type`, Copy + "Open in WhatsApp" actions.
- **Invite link → set-password flow fixed** — `/auth/confirm` and
  `/auth/callback` no longer redirect to the proxy's internal origin;
  clear message on `/login` for an already-used invite/reset link.
- **Platform-admin delete business + edit member** added to admin UI.
- Full product build-out through Phase 1 multi-business (see git log
  `352df45`..`969bfab` and prior — T1–T9 single-number pilot, M1-0…M1-8
  multi-business/tenant-scoping, catalog demo flow, guided prospect
  flow, production number cutover, mobile/PWA readiness). Not re-listed
  here in full; `git log --oneline` is authoritative for history.

## Known issue (context only — don't fix blindly)

Test number **+91 89256 57072** (WABA `1030157753491654`, phone id
`1162336830290815`, created earlier through a separate "WACRM" dev
Meta app, not the production "Watnest" app):
- only Watnest is subscribed to it, and `webhook_configuration` points
  to our URL;
- outbound/delivery works (double tick), but **no inbound webhooks
  arrive at all** — nothing in Nginx/app logs;
- its templates are stuck `PENDING`.

Treat as a Meta-side issue tied to this legacy dev WABA, not a bug in
our code. Real clients are tested with a fresh number and work fine.
A second real client's WABA is also not receiving webhooks — suspected
wrong Meta App's `META_APP_SECRET` assigned; under separate
investigation, don't conflate with the above.

**Grocery pack flow** (`grocery.ts`, applied live to the HomeButton
demo business 2026-12-30 for the demo pack-switcher) — live-tested on
WhatsApp and it keeps re-asking "choose an option" instead of
advancing. Not investigated yet — deliberately deferred, not fixed
blindly. Next time: get the exact message sequence (what was
typed/tapped, in what order) from whoever hits it again, then trace
it through `grocery.ts`'s flow definition and `node-handlers.ts`'s
`collect_input`/list-reply matching before changing anything.

## Open items (in this order unless told otherwise)

- [x] **1. Webhook diagnostics** — built, `a6490dc`; migration 057
      applied and deployed (2026-12-27).
  - [x] Invalid-signature hits logged to `app_errors` with
        `entry[0].id` + "signed by a different Meta app" hint,
        rate-limited 1/5min, no payload body (webhook `route.ts` POST).
  - [x] Debug panel (`debug-panel.tsx`): "Check subscribed apps" button
        (new `getSubscribedApps()` in meta-api.ts, warns on any app id
        other than `META_APP_ID`, or none); "Phone webhook config" free
        via `getPhoneNumberStatus()`'s new `platform_type`/
        `webhook_configuration` fields on the existing health-check
        button; "last webhook received" per account from the new
        `whatsapp_accounts.last_webhook_at` column.
- [x] **2. Admin "Finish setup" button** for API-only clients — reused
      M1-4's `connectWhatsAppNumber()` (already did fetch-status →
      register-if-needed → subscribe → save, idempotent, audit-logged,
      with the exact-fix hint for "system user not assigned to this
      WABA") instead of a parallel flow. Added its one real gap: a
      caller-supplied `pin` (an Embedded-Signup number may already have
      WhatsApp's 2-step PIN set, so an auto-generated one fails
      registration) — threaded through `/api/business/whatsapp-
      accounts/connect` to a new field on `ConnectNumberPanel`
      (`connect-number-panel.tsx`), which already lived on the admin
      business page and now reads "Finish setup" for
      `connection_type === 'api_only'` businesses (migration 056).
- [x] **3. Coexistence + in-app Embedded Signup** — built behind
      `ES_ENABLED`/`NEXT_PUBLIC_ES_ENABLED` (both default off). Spec +
      "Corrections" section (checked against Meta's current docs and
      this codebase before building): `docs/Phase0/COEXISTENCE_EMBEDDED_SIGNUP.md`.
      **Not yet live** — needs, in order: (a) migration 058 applied to
      dev then prod, (b) Meta dashboard config_id set up (spec Part 1),
      (c) `ES_ENABLED`/`NEXT_PUBLIC_ES_ENABLED`/`NEXT_PUBLIC_META_APP_ID`/
      `NEXT_PUBLIC_META_ES_CONFIG_ID` set, (d) a real end-to-end test per
      the spec's Part 3 test plan. `npm run test:regression`'s A9/A10
      currently fail against the dev Supabase project for exactly reason
      (a) — `getWhatsAppClient`'s SELECT now references
      `onboarding_type`/`link_status`, which don't exist there until 058
      is pushed; expected until then, not a code bug.
  - Migration `058_coexistence_embedded_signup.sql`: `whatsapp_accounts.
    link_status/disconnected_reason/disconnected_at/connected_at/
    history_sync_status/contacts_sync_status` (deliberately NOT a new
    `connection_type`/`business_token_enc`/`pin_enc` — reuses
    `onboarding_type`/`access_token_encrypted`/`register_pin_encrypted`,
    see the spec's corrections), `businesses.mode`, `messages.source`,
    `insert_synced_message()` RPC, `broadcast_recipients` gains
    `'blocked_payment'`.
  - `src/lib/whatsapp/embedded-signup.ts` + `/api/whatsapp/embedded-signup`
    route: exchange code → verify ownership → reject cross-business →
    subscribe → register (api_only only) → request contacts+history
    sync (coexistence only) → upsert. Reuses `connect-number.ts`'s
    `randomSixDigitPin`.
  - `src/lib/whatsapp/coexistence-webhook.ts`: `account_update`
    (PARTNER_REMOVED/ACCOUNT_OFFBOARDED/ACCOUNT_RECONNECTED →
    `link_status`, routes by `waba_info.waba_id` else `entry.id` — these
    events never carry a phone number), `smb_message_echoes`, `history`
    (chunked, `phase`/`progress`), `smb_app_state_sync` (contact add
    only — remove is a deliberate no-op). Wired into the webhook route's
    existing dispatch.
  - `account-resolver.ts`'s `WhatsAppClient` gained `onboardingType`/
    `linkStatus`; `broadcasts/worker.ts` clamps a coexistence account to
    `COEX_MPS` (default/max 20, Meta's own documented cap), maps error
    131042 → `blocked_payment`, and skips the Meta call entirely when
    `link_status='disconnected'`.
  - `components/settings/embedded-signup-panel.tsx` (FB SDK v4 login,
    gated by `NEXT_PUBLIC_ES_ENABLED`), shown above the existing manual
    Connect Number panel in Settings.
  - CLAUDE.md updated: Coexistence/Embedded Signup moved from "out of
    scope" to its own in-scope section.
- [ ] **4. Later**: Razorpay subscriptions (shared Razorpay account
      with another product → filter by `notes.product='watnest'`),
      mobile PWA polish.
- [x] **5. Flow engine + industry packs**
      (`docs/Phase0/INDUSTRY_FLOW_PACKS.md`) — Parts A-F all done, see
      Done above (Part F has the full final report). Migrations 061
      and 062 **applied to prod** (2026-12-30, confirmed via a direct
      schema query — the CLI's own migration-tracking table on prod
      isn't reliable, see Part F's note). Nothing in this feature has
      been pushed to the `watnest` remote yet, and the app itself
      hasn't been redeployed since — the new code (packs UI, leads
      view, Settings → Business, admin apply-on-behalf) isn't live for
      real users until that push + deploy happens, even though the DB
      is ready for it.

## Prod facts (no secrets)

- Host: Hostinger VPS, Mumbai. Domain: `watnest.homebutton.tech`.
- OS user: `watnest`, app at `/home/watnest/app`.
- PM2 apps: `watnest-app` (`next start -p 3100`), `watnest-worker`
  (broadcast-queue poller). `deploy/ecosystem.config.js` defines both.
- Nginx + Let's Encrypt (certbot) in front, proxying to port 3100.
- Deploy: push to `watnest/main` → on the VPS, `bash deploy/update.sh`
  (git pull, `npm ci`, build, `pm2 reload`).
- Migrations: `npx supabase db push` from the Mac (CLI pinned to
  `2.122.1` — never upgrade it). Prod Supabase project: Mumbai region,
  linked. Dev: Tokyo region project (`.env.local`). Latest applied
  file: 057 (`057_whatsapp_accounts_last_webhook.sql`), 2026-12-27.
  **058 (`058_coexistence_embedded_signup.sql`) is written but NOT yet
  pushed anywhere** — do that before open item 3 can go live.
- Meta: app "Watnest" (`2957486041318142`), Verified Tech Provider;
  platform system user "Praveen" token in `WHATSAPP_SYSTEM_TOKEN`.
  Webhook route: `/api/whatsapp/webhook`
  (fields: `messages`, `message_template_status_update`,
  `message_template_quality_update`; the webhook route now also
  handles `account_update`, `smb_message_echoes`, `history`,
  `smb_app_state_sync` for open item 3 — subscribe to them in Meta's
  dashboard, spec Part 1, once 058 is applied and ES_ENABLED is turned on).
- Cron jobs beyond the worker (`watnest-reports`, `watnest-automations`,
  `watnest-flows`, `watnest-coupon-expiry`, `watnest-error-cleanup`):
  scheduled via `scripts/ops/setup-cron.sql` / `run-setup-cron.sh`.
- Client onboarding today (API-only): admin creates business → owner
  invite → client completes the Meta-hosted Embedded Signup link →
  we assign the system user to the WABA → register the number
  (api_only) → `POST /{waba}/subscribed_apps` → Connect Number in
  Watnest UI.

## How to resume

1. Read this file top to bottom.
2. `CLAUDE.md` for working rules (never touch prod Supabase directly,
   migration conventions, RLS pattern, test/lint/build gate before
   commit).
3. `src/lib/whatsapp/account-resolver.ts` (`getWhatsAppClient`) and
   `src/lib/whatsapp/meta-api.ts` — all Graph API calls go through these.
4. For open item 3: `docs/phase0/COEXISTENCE_EMBEDDED_SIGNUP.md` Part 2,
   and `src/lib/whatsapp/connect-number.ts` for the manual flow it
   will eventually replace for API-only/coexistence clients.
5. `docs/ADMIN_GUIDE.md` for how the admin-facing features above are
   meant to be used operationally.
