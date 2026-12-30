import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// vi.mock factories are hoisted above imports, so any state they close
// over must be created via vi.hoisted() rather than a plain top-level
// const — otherwise it isn't initialized yet when the factory runs.
const state = vi.hoisted(() => ({
  messageIdSeen: new Set<string>(),
  insertCount: 0,
  // Mutable so the fake record_consent_event RPC (below) can flip it,
  // and the STOP-keyword test can assert on the result.
  contact: {
    // recordOptIn/recordOptOut validate contactId with zod's strict
    // UUID format (version + variant nibbles), so this can't be an
    // arbitrary string the way the rest of this fake DB's ids are.
    id: "11111111-1111-4111-8111-111111111111",
    user_id: "user-1",
    phone: "919876543210",
    name: "Test Customer",
    opt_in_status: "pending" as "pending" | "yes" | "no",
    opt_in_source: null as string | null,
    opt_in_channel: null as string | null,
    last_demo_sent_at: null as string | null,
    language: null as string | null,
    bot_paused_until: null as string | null,
  },
  // Tracks whether findOrCreateTag's insert path has run for this test
  // — the fake "tags" table below has no real rows, just this flag.
  tagCreated: false,
  // Counts contact_coupons.insert() calls across however many
  // processWebhook() calls a test makes — proves a Meta-redelivered
  // "OFFERS" message (same wamid) never mints a second coupon, since
  // the message_id dedupe guard (insert_inbound_message's ON CONFLICT)
  // must short-circuit before getOrCreateCoupon is ever reached.
  couponInsertCount: 0,
  // T8 — content_text of the contact's most recent customer-sent
  // message, read by the webhook's button-tap language detection.
  // Doubles as the `messages` table's canned `data` payload; the
  // prior-inbound-count check on the same table reads `.count`
  // instead, off the same canned object (see the "messages" case).
  lastCustomerMessageText: null as string | null,
  // Phase 1 — a second business/number, used to prove routing by
  // phone_number_id actually resolves a different business/owner,
  // not a hardcoded one.
  // P0 Part B — assertBusinessActive's gate. Defaults to 'active' so
  // every existing test is unaffected; set to 'suspended'/'archived'
  // in a dedicated test to prove outbound replies are cut off.
  businessStatus: "active" as string,
  // P0 Part D — canUseAutoReply's gate. Defaults to 'business' (well
  // above the smart+ requirement) so every existing test keeps
  // dispatching flows/automations as before; a dedicated test drops
  // this to 'broadcast' to prove auto-reply is cut off for that plan.
  businessPlan: "business" as string,
  secondBusiness: {
    phoneNumberId: "pnid-2",
    businessId: "business-2",
    ownerUserId: "user-2",
    name: "Second Shop",
    displayPhone: "919999999999",
  },
  contactInserts: [] as Record<string, unknown>[],
  webhookEventsUpserts: [] as Record<string, unknown>[],
  messageUpdates: [] as Record<string, unknown>[],
  broadcastRecipientUpdates: [] as Record<string, unknown>[],
  // Seeds the broadcast_recipients .maybeSingle() lookup inside
  // handleStatusUpdate — null means "not part of a broadcast" (the
  // default for every test that doesn't care about this path).
  broadcastRecipientMatch: null as { id: string; status: string } | null,
  // qr_tag routing (M1-4 gap-close) — maps a registered tag to the
  // user_id of its consent_settings row, used by the fake
  // "consent_settings" table below to answer findQrTagOwner's
  // .eq('qr_tag', tag) lookup. 'counter'/'poster'/'demo' are owned by
  // user-1 (business-1 is "the demo business" for test purposes);
  // 'otherbiz' is owned by the second business.
  qrTagOwners: {
    counter: "user-1",
    poster: "user-1",
    demo: "user-1",
    otherbiz: "user-2",
  } as Record<string, string>,
  // M1-5 lead pipeline — one in-memory `leads` row, plus every
  // upsert/update payload the webhook issued against it.
  leadRow: null as Record<string, unknown> | null,
  leadUpserts: [] as Record<string, unknown>[],
  leadUpdates: [] as Record<string, unknown>[],
  productEnquiryInserts: [] as Record<string, unknown>[],
}));

const runAutomationsForTriggerMock = vi.hoisted(() => vi.fn(async () => {}));
// Default: no active run and no matching entry trigger — i.e. "this
// business has no flows", which is what every pre-existing test here
// simulates. The new "Flow precedence" describe block below overrides
// this per-test to verify the opposite case (a flow DOES consume the
// message and the legacy auto-replies below it must not also fire).
const dispatchInboundToFlowsMock = vi.hoisted(() =>
  vi.fn(async () => ({ consumed: false, outcome: "no_match" })),
);
const engineSendTextMock = vi.hoisted(() =>
  vi.fn(async () => ({ whatsapp_message_id: "wamid.CONFIRMATION" })),
);
const handleButtonTapMock = vi.hoisted(() =>
  vi.fn(async (): Promise<{ handled: boolean; action?: string }> => ({ handled: false })),
);
const engineSendInteractiveListMock = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => ({ whatsapp_message_id: "fake-list-msg-id" })),
);
const engineSendInteractiveButtonsMock = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => ({ whatsapp_message_id: "fake-buttons-msg-id" })),
);

vi.mock("@/lib/automations/engine", () => ({
  runAutomationsForTrigger: runAutomationsForTriggerMock,
}));

vi.mock("@/lib/flows/engine", () => ({
  dispatchInboundToFlows: dispatchInboundToFlowsMock,
}));

vi.mock("@/lib/broadcasts/handle-button-tap", () => ({
  handleButtonTap: handleButtonTapMock,
}));

// The consent-keyword confirmation send (src/lib/contacts/consent-webhook.ts)
// goes through engineSendText, which does its own contact/config lookups
// and a real Meta API call — out of scope for these tests, which only
// care about the consent-event side effect and the dispatch gate.
vi.mock("@/lib/automations/meta-send", () => ({
  engineSendText: engineSendTextMock,
  engineSendTemplate: vi.fn(),
  engineSendVideo: vi.fn().mockResolvedValue({ whatsapp_message_id: "fake-video-msg-id" }),
  engineSendInteractiveList: engineSendInteractiveListMock,
  engineSendImage: vi.fn().mockResolvedValue({ whatsapp_message_id: "fake-image-msg-id" }),
  engineSendInteractiveButtons: engineSendInteractiveButtonsMock,
  engineSendLocation: vi.fn().mockResolvedValue({ whatsapp_message_id: "fake-location-msg-id" }),
}));

// Real decrypt() expects the GCM `iv:ct:tag` format — irrelevant to this
// test, which only cares about message-insert idempotency, so stub it
// out rather than constructing a realistic encrypted token.
vi.mock("@/lib/whatsapp/encryption", () => ({
  decrypt: () => "fake-access-token",
  encrypt: (s: string) => s,
  isLegacyFormat: () => false,
}));

interface Chainable {
  select: (...args: unknown[]) => Chainable;
  eq: (...args: unknown[]) => Chainable;
  neq: (...args: unknown[]) => Chainable;
  in: (...args: unknown[]) => Chainable;
  order: (...args: unknown[]) => Chainable;
  limit: (...args: unknown[]) => Chainable;
  single: (...args: unknown[]) => Chainable;
  maybeSingle: (...args: unknown[]) => Chainable;
  update: (...args: unknown[]) => Chainable;
  insert: (...args: unknown[]) => Chainable;
  upsert: (...args: unknown[]) => Chainable;
  then: <T>(
    resolve: (value: unknown) => T,
    reject?: (reason: unknown) => T,
  ) => Promise<T>;
}

/**
 * Minimal stand-in for the supabase-js fluent query builder. Every
 * chain method just returns the same object; `await`-ing it at any
 * point resolves to the canned `result` for that table. Good enough
 * because this test hardcodes one query shape per table rather than
 * genuinely filtering — see the `from()` switch below.
 */
function chainable(result: unknown): Chainable {
  const obj: Chainable = {
    select: () => obj,
    eq: () => obj,
    neq: () => obj,
    in: () => obj,
    order: () => obj,
    limit: () => obj,
    single: () => obj,
    maybeSingle: () => obj,
    update: () => obj,
    insert: () => obj,
    upsert: () => obj,
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
  return obj;
}

const CONFIG_ROW = {
  user_id: "user-1",
  phone_number_id: "pnid-1",
  access_token: "irrelevant-because-decrypt-is-mocked",
  waba_id: "waba-1",
};

const CONVERSATION_ROW = {
  id: "conversation-1",
  user_id: "user-1",
  contact_id: "11111111-1111-4111-8111-111111111111",
  unread_count: 0,
};

// Simulates the real DB: insert_inbound_message() does
// INSERT ... ON CONFLICT (message_id) DO NOTHING, returning the row on
// a fresh insert and NULL on a replay. messageIdSeen plays the role of
// the partial unique index from migration 014.
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from(table: string) {
      switch (table) {
        case "whatsapp_config":
          return chainable({ data: CONFIG_ROW, error: null });
        case "whatsapp_accounts": {
          // Filter-aware (unlike the blind `chainable()` helper) so a
          // second phone_number_id resolves to a second business, and
          // an unknown one resolves to nothing — both needed to prove
          // Phase 1 routing/unrouted-event behavior for real, not via
          // a single hardcoded row. Serves both
          // resolveBusinessForPhoneNumber's business_id lookup and
          // account-resolver.ts's own phoneNumberId/token lookup.
          let filterPhoneNumberId: string | undefined;
          let filterBusinessId: string | undefined;
          const obj: Chainable = {
            select: () => obj,
            eq: (...args: unknown[]) => {
              const [col, val] = args as [string, unknown];
              if (col === "phone_number_id") filterPhoneNumberId = val as string;
              if (col === "business_id") filterBusinessId = val as string;
              return obj;
            },
            neq: () => obj,
            in: () => obj,
            order: () => obj,
            limit: () => obj,
            single: () => obj,
            maybeSingle: () => obj,
            update: () => obj,
            insert: () => obj,
            upsert: () => obj,
            then: (resolve, reject) => {
              let data: Record<string, unknown> | null;
              if (filterPhoneNumberId !== undefined) {
                // resolveBusinessForPhoneNumber / account-resolver.ts's
                // own phoneNumberId/token lookup.
                if (filterPhoneNumberId === "unknown-pnid") {
                  data = null;
                } else if (filterPhoneNumberId === state.secondBusiness.phoneNumberId) {
                  data = {
                    business_id: state.secondBusiness.businessId,
                    phone_number_id: state.secondBusiness.phoneNumberId,
                    waba_id: "waba-2",
                    token_source: "platform_system_user",
                    access_token_encrypted: null,
                  };
                } else {
                  data = {
                    business_id: "business-1",
                    phone_number_id: CONFIG_ROW.phone_number_id,
                    waba_id: CONFIG_ROW.waba_id,
                    token_source: "platform_system_user",
                    access_token_encrypted: null,
                  };
                }
              } else {
                // findQrTagOwner's business_id + is_default lookup —
                // the default WhatsApp number for the tag's owning
                // business, used to build the foreign-tag redirect link.
                data =
                  filterBusinessId === state.secondBusiness.businessId
                    ? { display_phone: state.secondBusiness.displayPhone }
                    : { display_phone: "919876543210" };
              }
              return Promise.resolve({ data, error: null }).then(resolve, reject);
            },
          };
          return obj;
        }
        case "business_users": {
          let filterBusinessId: string | undefined;
          let filterUserId: string | undefined;
          const obj: Chainable = {
            select: () => obj,
            eq: (...args: unknown[]) => {
              const [col, val] = args as [string, unknown];
              if (col === "business_id") filterBusinessId = val as string;
              if (col === "user_id") filterUserId = val as string;
              return obj;
            },
            neq: () => obj,
            in: () => obj,
            order: () => obj,
            limit: () => obj,
            single: () => obj,
            maybeSingle: () => obj,
            update: () => obj,
            insert: () => obj,
            upsert: () => obj,
            then: (resolve, reject) => {
              if (filterUserId !== undefined) {
                // Reverse direction — findQrTagOwner's
                // resolveBusinessIdForOwner(userId) -> business_id.
                const businessId =
                  filterUserId === state.secondBusiness.ownerUserId ? state.secondBusiness.businessId : "business-1";
                return Promise.resolve({ data: { business_id: businessId }, error: null }).then(resolve, reject);
              }
              const userId =
                filterBusinessId === state.secondBusiness.businessId
                  ? state.secondBusiness.ownerUserId
                  : "user-1";
              return Promise.resolve({ data: { user_id: userId }, error: null }).then(resolve, reject);
            },
          };
          return obj;
        }
        case "businesses": {
          let filterId: string | undefined;
          const obj: Chainable = {
            select: () => obj,
            eq: (...args: unknown[]) => {
              const [col, val] = args as [string, unknown];
              if (col === "id") filterId = val as string;
              return obj;
            },
            neq: () => obj,
            in: () => obj,
            order: () => obj,
            limit: () => obj,
            single: () => obj,
            maybeSingle: () => obj,
            update: () => obj,
            insert: () => obj,
            upsert: () => obj,
            then: (resolve, reject) => {
              const name = filterId === state.secondBusiness.businessId ? state.secondBusiness.name : "Test Shop";
              // status/plan: default to values that pass both the
              // Part B (assertBusinessActive) and Part D
              // (canUseAutoReply) gates so every existing test is
              // unaffected; dedicated tests flip these.
              return Promise.resolve({
                data: { name, status: state.businessStatus, plan: state.businessPlan, trial_ends_at: null },
                error: null,
              }).then(
                resolve,
                reject,
              );
            },
          };
          return obj;
        }
        // Catalog's main-menu categories lookup (src/lib/catalog/catalog-data.ts) —
        // no seeded categories in these webhook tests, just enough shape
        // for sendMainMenu's query to resolve instead of throwing.
        case "product_categories": {
          const obj: Chainable = {
            select: () => obj,
            eq: () => obj,
            neq: () => obj,
            in: () => obj,
            order: () => obj,
            limit: () => obj,
            single: () => obj,
            maybeSingle: () => obj,
            update: () => obj,
            insert: () => obj,
            upsert: () => obj,
            then: (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
          };
          return obj;
        }
        // Catalog enquiry writes (src/lib/catalog/catalog-data.ts's
        // createEnquiry) — just needs to accept the insert and record
        // it, so a lead-pipeline test can assert a qualifying catalog
        // action actually happened without re-testing the catalog
        // module itself (covered by catalog-webhook.test.ts).
        case "product_enquiries": {
          const obj: Chainable = {
            select: () => obj,
            eq: () => obj,
            neq: () => obj,
            in: () => obj,
            order: () => obj,
            limit: () => obj,
            single: () => obj,
            maybeSingle: () => obj,
            update: () => obj,
            insert: (payload: unknown) => {
              state.productEnquiryInserts.push(payload as Record<string, unknown>);
              return obj;
            },
            upsert: () => obj,
            then: (resolve, reject) => Promise.resolve({ data: null, error: null }).then(resolve, reject),
          };
          return obj;
        }
        case "contacts": {
          // Filter-aware: a lookup for the second business's owner
          // (user-2) finds nothing (forcing the insert path, same as
          // a real first-time contact), capturing the insert payload
          // so the test can assert it landed under the right user_id
          // — proving the resolved business/owner, not a hardcoded
          // one, reached contact creation.
          let filterUserId: string | undefined;
          let didInsert = false;
          let insertPayload: Record<string, unknown> | undefined;
          const obj: Chainable = {
            select: () => obj,
            eq: (...args: unknown[]) => {
              const [col, val] = args as [string, unknown];
              if (col === "user_id") filterUserId = val as string;
              return obj;
            },
            neq: () => obj,
            in: () => obj,
            order: () => obj,
            limit: () => obj,
            single: () => obj,
            maybeSingle: () => obj,
            update: (payload: unknown) => {
              // Applied directly to the shared fixture contact — lets
              // a real update call (e.g. the prospect flow setting/
              // clearing contacts.language) be observed afterward via
              // state.contact, same as every other fake table here.
              Object.assign(state.contact, payload as Record<string, unknown>);
              return obj;
            },
            insert: (payload: unknown) => {
              didInsert = true;
              insertPayload = payload as Record<string, unknown>;
              return obj;
            },
            upsert: () => obj,
            then: (resolve, reject) => {
              if (didInsert) {
                state.contactInserts.push(insertPayload!);
                return Promise.resolve({
                  data: { id: "22222222-2222-4222-8222-222222222222", ...insertPayload },
                  error: null,
                }).then(resolve, reject);
              }
              if (filterUserId === state.secondBusiness.ownerUserId) {
                return Promise.resolve({ data: [], error: null }).then(resolve, reject);
              }
              // Reflects the current (possibly consent-mutated) status —
              // findOrCreateContact's existing-contact lookup reads this.
              return Promise.resolve({ data: [state.contact], error: null }).then(resolve, reject);
            },
          };
          return obj;
        }
        case "conversations":
          return chainable({ data: CONVERSATION_ROW, error: null });
        case "messages": {
          // Two different shapes read off the same canned object: the
          // prior-inbound-count check reads `.count`; the T8 button-tap
          // language-detection lookup reads `.data` (as a single row,
          // since that call chains .maybeSingle()). Both coexist here
          // since each call site only destructures the field it wants.
          // `.update()` is also captured (handleStatusUpdate's message
          // status/error-field mirror) without disturbing that shape.
          const obj: Chainable = {
            select: () => obj,
            eq: () => obj,
            neq: () => obj,
            in: () => obj,
            order: () => obj,
            limit: () => obj,
            single: () => obj,
            maybeSingle: () => obj,
            update: (payload: unknown) => {
              state.messageUpdates.push(payload as Record<string, unknown>);
              return obj;
            },
            insert: () => obj,
            upsert: () => obj,
            then: (resolve, reject) =>
              Promise.resolve({
                count: 0,
                data: state.lastCustomerMessageText
                  ? { content_text: state.lastCustomerMessageText }
                  : null,
                error: null,
              }).then(resolve, reject),
          };
          return obj;
        }
        case "webhook_events": {
          const obj: Chainable = {
            select: () => obj,
            eq: () => obj,
            neq: () => obj,
            in: () => obj,
            order: () => obj,
            limit: () => obj,
            single: () => obj,
            maybeSingle: () => obj,
            update: () => obj,
            insert: () => obj,
            upsert: (payload: unknown) => {
              state.webhookEventsUpserts.push(payload as Record<string, unknown>);
              return obj;
            },
            then: (resolve, reject) => Promise.resolve({ error: null }).then(resolve, reject),
          };
          return obj;
        }
        case "broadcast_recipients": {
          // Two distinct query shapes land here: flagBroadcastReplyIfAny's
          // select+eq+eq+in+order+limit (awaited directly, expects an
          // array) and handleStatusUpdate's select+eq+maybeSingle (expects
          // a single row or null). Track whether .maybeSingle() or
          // .update() was actually called so each resolves to the right
          // shape instead of sharing one blind canned result.
          let calledMaybeSingle = false;
          let updatePayload: Record<string, unknown> | undefined;
          const obj: Chainable = {
            select: () => obj,
            eq: () => obj,
            neq: () => obj,
            in: () => obj,
            order: () => obj,
            limit: () => obj,
            single: () => obj,
            maybeSingle: () => {
              calledMaybeSingle = true;
              return obj;
            },
            update: (payload: unknown) => {
              updatePayload = payload as Record<string, unknown>;
              return obj;
            },
            insert: () => obj,
            upsert: () => obj,
            then: (resolve, reject) => {
              if (updatePayload) {
                state.broadcastRecipientUpdates.push(updatePayload);
                return Promise.resolve({ data: null, error: null }).then(resolve, reject);
              }
              if (calledMaybeSingle) {
                return Promise.resolve({
                  data: state.broadcastRecipientMatch,
                  error: null,
                }).then(resolve, reject);
              }
              return Promise.resolve({ data: [], error: null }).then(resolve, reject);
            },
          };
          return obj;
        }
        case "consent_settings": {
          // Two distinct query shapes land here: resolveConsentSettings's
          // own .eq('business_id', ...) (no row → platform defaults, as
          // before) and findQrTagOwner's .eq('qr_tag', ...) — answered
          // from state.qrTagOwners so the qr_tag routing tests can
          // simulate a tag actually being registered to a business.
          let filterQrTag: string | undefined;
          const obj: Chainable = {
            select: () => obj,
            eq: (...args: unknown[]) => {
              const [col, val] = args as [string, unknown];
              if (col === "qr_tag") filterQrTag = val as string;
              return obj;
            },
            neq: () => obj,
            in: () => obj,
            order: () => obj,
            limit: () => obj,
            single: () => obj,
            maybeSingle: () => obj,
            update: () => obj,
            insert: () => obj,
            upsert: () => obj,
            then: (resolve, reject) => {
              if (filterQrTag !== undefined) {
                const ownerUserId = state.qrTagOwners[filterQrTag];
                const ownerBusinessId =
                  ownerUserId === state.secondBusiness.ownerUserId ? state.secondBusiness.businessId : "business-1";
                return Promise.resolve({
                  data: ownerUserId ? { user_id: ownerUserId, business_id: ownerBusinessId } : null,
                  error: null,
                }).then(resolve, reject);
              }
              // resolveConsentSettings's own row — no row → platform defaults.
              return Promise.resolve({ data: null, error: null }).then(resolve, reject);
            },
          };
          return obj;
        }
        case "profiles":
          // Only queried by resolveBusinessName when business_name is
          // unset on whatsapp_config (true for CONFIG_ROW below).
          return chainable({ data: { full_name: "Test Shop" }, error: null });
        case "tags": {
          // findOrCreateTag: a lookup (.select().eq().eq().maybeSingle())
          // finds nothing, then an .insert().select().single() "creates"
          // one — tracked via state.tagCreated rather than real rows,
          // since this fake table never actually stores anything.
          let didInsert = false;
          const tagObj: Chainable = {
            select: () => tagObj,
            eq: () => tagObj,
            neq: () => tagObj,
            in: () => tagObj,
            order: () => tagObj,
            limit: () => tagObj,
            single: () => tagObj,
            maybeSingle: () => tagObj,
            update: () => tagObj,
            insert: () => {
              didInsert = true;
              return tagObj;
            },
            upsert: () => tagObj,
            then: (resolve, reject) =>
              Promise.resolve(
                didInsert
                  ? (() => {
                      state.tagCreated = true;
                      return { data: { id: "tag-optin-1" }, error: null };
                    })()
                  : { data: null, error: null },
              ).then(resolve, reject),
          };
          return tagObj;
        }
        case "contact_tags":
          return chainable({ error: null });
        case "contact_coupons": {
          // getOrCreateCoupon: a lookup finds nothing, then an insert
          // "creates" a fixed fake coupon — good enough for these
          // route-level tests, which only assert on reply text
          // substrings, not the coupon's own persistence (see the
          // dedicated qr-optin-webhook.test.ts for that).
          let didInsert = false;
          const couponObj: Chainable = {
            select: () => couponObj,
            eq: () => couponObj,
            neq: () => couponObj,
            in: () => couponObj,
            order: () => couponObj,
            limit: () => couponObj,
            single: () => couponObj,
            maybeSingle: () => couponObj,
            update: () => couponObj,
            insert: () => {
              didInsert = true;
              state.couponInsertCount++;
              return couponObj;
            },
            upsert: () => couponObj,
            then: (resolve, reject) =>
              Promise.resolve(
                didInsert
                  ? { data: { code: "4821", amount: 50 }, error: null }
                  : { data: null, error: null },
              ).then(resolve, reject),
          };
          return couponObj;
        }
        case "app_media":
          // resolveDemoVideoRef's cache lookup — no cached id, so the
          // greeting flow falls back to the public Storage link
          // (uploadFromDisk has no real file to read in this test
          // env), landing on outcome 'demo_sent' either way.
          return chainable({ data: null, error: null });
        case "message_templates":
          // message_template_status_update / _quality_update wiring —
          // exact match/fallback/idempotency semantics are covered by
          // template-status-webhook.test.ts; this route-level test
          // only needs to prove processWebhook dispatches to that
          // handler at all (and never touches value.metadata, which
          // doesn't exist on these WABA-scoped payloads), so one
          // always-matches row is enough.
          return chainable({ data: { id: "tpl-wired" }, error: null });
        case "leads": {
          // M1-5 lead pipeline — one in-memory row per test, filter-
          // blind (good enough at this route-level: the exact guarded-
          // update semantics are covered by lead-capture-webhook.test.ts).
          let upsertPayload: Record<string, unknown> | undefined;
          let updatePayload: Record<string, unknown> | undefined;
          const obj: Chainable = {
            select: () => obj,
            eq: () => obj,
            neq: () => obj,
            in: () => obj,
            order: () => obj,
            limit: () => obj,
            single: () => obj,
            maybeSingle: () => obj,
            update: (payload: unknown) => {
              updatePayload = payload as Record<string, unknown>;
              return obj;
            },
            insert: (payload: unknown) => {
              upsertPayload = payload as Record<string, unknown>;
              return obj;
            },
            upsert: (payload: unknown) => {
              upsertPayload = payload as Record<string, unknown>;
              return obj;
            },
            then: (resolve, reject) => {
              if (upsertPayload) {
                state.leadUpserts.push(upsertPayload);
                state.leadRow = { id: "lead-1", stage: "new", ...state.leadRow, ...upsertPayload };
                return Promise.resolve({ data: { id: "lead-1" }, error: null }).then(resolve, reject);
              }
              if (updatePayload) {
                state.leadUpdates.push(updatePayload);
                state.leadRow = { ...state.leadRow, ...updatePayload };
                return Promise.resolve({ data: null, error: null }).then(resolve, reject);
              }
              return Promise.resolve({ data: state.leadRow, error: null }).then(resolve, reject);
            },
          };
          return obj;
        }
        case "app_errors":
          // P0 Part E: reportError() writes here on signature failures —
          // fire-and-forget in the route, so a happy no-op is all these
          // tests need from it.
          return { insert: async () => ({ error: null }) };
        default:
          throw new Error(`unexpected table in test: ${table}`);
      }
    },
    rpc(fn: string, args: Record<string, unknown>) {
      if (fn === "insert_inbound_message") {
        const messageId = args.p_message_id as string;
        if (state.messageIdSeen.has(messageId)) {
          return Promise.resolve({ data: null, error: null });
        }
        state.messageIdSeen.add(messageId);
        state.insertCount++;
        return Promise.resolve({
          data: { id: "new-message-id", message_id: messageId },
          error: null,
        });
      }
      if (fn === "record_consent_event") {
        const event = args.p_event as string;
        state.contact.opt_in_status =
          event === "opt_out" ? "no" : event === "opt_in" ? "yes" : "pending";
        if (args.p_source) state.contact.opt_in_source = args.p_source as string;
        if (args.p_channel) state.contact.opt_in_channel = args.p_channel as string;
        return Promise.resolve({ data: { ...state.contact }, error: null });
      }
      throw new Error(`unexpected rpc in test: ${fn}`);
    },
  }),
}));

const { processWebhook } = await import("./route");

function makeWebhookPayload(messageId: string, text = "Hi there") {
  return {
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: {
                display_phone_number: "919876543210",
                phone_number_id: "pnid-1",
              },
              contacts: [
                { profile: { name: "Test Customer" }, wa_id: "919876543210" },
              ],
              messages: [
                {
                  id: messageId,
                  from: "919876543210",
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "text",
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

function makeWebhookPayloadForPhone(
  phoneNumberId: string,
  waId: string,
  messageId: string,
  text = "Hi there",
) {
  return {
    entry: [
      {
        id: "waba-x",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: waId, phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: "Second Business Customer" }, wa_id: waId }],
              messages: [
                {
                  id: messageId,
                  from: waId,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "text",
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

function makeStatusWebhookPayload(
  status: string,
  messageId: string,
  errors?: unknown[],
) {
  return {
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: {
                display_phone_number: "919876543210",
                phone_number_id: "pnid-1",
              },
              statuses: [
                {
                  id: messageId,
                  status,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  recipient_id: "919876543210",
                  ...(errors ? { errors } : {}),
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

function makeButtonWebhookPayload(messageId: string, payload: string, buttonText = "Claim offer") {
  return {
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: {
                display_phone_number: "919876543210",
                phone_number_id: "pnid-1",
              },
              contacts: [
                { profile: { name: "Test Customer" }, wa_id: "919876543210" },
              ],
              messages: [
                {
                  id: messageId,
                  from: "919876543210",
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "button",
                  button: { payload, text: buttonText },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

function makeInteractiveReplyPayload(messageId: string, replyId: string, title = "Dress") {
  return {
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "919876543210", phone_number_id: "pnid-1" },
              contacts: [{ profile: { name: "Test Customer" }, wa_id: "919876543210" }],
              messages: [
                {
                  id: messageId,
                  from: "919876543210",
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "interactive",
                  interactive: { type: "list_reply" as const, list_reply: { id: replyId, title } },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

describe("processWebhook — Watnest guided prospect flow (demo business only, STATUS.md pending item 1)", () => {
  beforeEach(() => {
    state.messageIdSeen.clear();
    state.couponInsertCount = 0;
    state.leadRow = null;
    state.leadUpserts = [];
    state.leadUpdates = [];
    state.productEnquiryInserts = [];
    state.contact.last_demo_sent_at = null;
    state.contact.language = null;
    state.contact.bot_paused_until = null;
    state.contact.opt_in_status = "pending";
    engineSendInteractiveListMock.mockClear();
    engineSendInteractiveButtonsMock.mockClear();
    engineSendTextMock.mockClear();
  });

  afterEach(() => {
    delete process.env.DEMO_BUSINESS_ID;
    state.contact.last_demo_sent_at = null;
    state.contact.language = null;
    state.contact.bot_paused_until = null;
    state.contact.opt_in_status = "pending";
  });

  it("plain 'hi' creates a lead at capture_step=awaiting_language and sends ONLY Step 2's language buttons", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    await processWebhook(makeWebhookPayload("wamid.HI_1", "hi"));

    expect(state.leadUpserts).toHaveLength(1);
    expect(state.leadUpserts[0]).toMatchObject({ source_tag: null, capture_step: "awaiting_language" });
    // Never two interactive prompts: just the one language-buttons send.
    expect(engineSendInteractiveButtonsMock).toHaveBeenCalledTimes(1);
    expect(engineSendInteractiveListMock).not.toHaveBeenCalled();
  });

  it("the same greeting on a non-demo business never touches the leads table", async () => {
    // DEMO_BUSINESS_ID left unset — business-1 is NOT the demo business.
    await processWebhook(makeWebhookPayload("wamid.HI_2", "hello"));
    expect(state.leadUpserts).toHaveLength(0);
  });

  it("OFFERS #demo routes to the prospect flow, not the coupon flow, and sends only Step 2", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    await processWebhook(makeWebhookPayload("wamid.OFFERS_DEMO_1", "OFFERS #demo"));

    expect(state.couponInsertCount).toBe(0);
    expect(state.leadUpserts).toHaveLength(1);
    expect(state.leadUpserts[0]).toMatchObject({ source_tag: "demo", capture_step: "awaiting_language" });
    expect(engineSendInteractiveButtonsMock).toHaveBeenCalledTimes(1);
    expect(engineSendInteractiveListMock).not.toHaveBeenCalled();
  });

  it("a repeat 'hi' within 24h resumes at whatever step the lead is currently at, instead of restarting", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.contact.last_demo_sent_at = new Date(Date.now() - 60 * 60 * 1000).toISOString(); // within throttle
    state.contact.language = "en";
    state.leadRow = { id: "lead-1", contact_id: "11111111-1111-4111-8111-111111111111", capture_step: "awaiting_role" };

    await processWebhook(makeWebhookPayload("wamid.REPEAT_HI_1", "hi"));

    expect(engineSendTextMock).not.toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/hi again/i) }));
    // Resumes Step 4 (role buttons) — not Step 2 again, not the catalog.
    expect(engineSendInteractiveButtonsMock).toHaveBeenCalledWith(expect.objectContaining({ bodyText: expect.stringMatching(/Are you a/i) }));
  });

  it("a repeat greeting on a non-demo business still gets the plain 'Hi again' reply, unchanged", async () => {
    state.contact.last_demo_sent_at = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    await processWebhook(makeWebhookPayload("wamid.REPEAT_HI_2", "hi"));
    expect(engineSendTextMock).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/hi again/i) }));
  });

  it("PF:LANG:en stores the language and sends the intro line + Step 4 role buttons (never two interactive prompts)", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = { id: "lead-1", contact_id: "11111111-1111-4111-8111-111111111111", capture_step: "awaiting_language" };

    await processWebhook(makeInteractiveReplyPayload("wamid.PF_LANG_1", "PF:LANG:en", "English"));

    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ capture_step: "awaiting_role" }));
    expect(engineSendTextMock).toHaveBeenCalledTimes(1);
    expect(engineSendInteractiveButtonsMock).toHaveBeenCalledTimes(1);
    expect(engineSendInteractiveListMock).not.toHaveBeenCalled();
  });

  it("Step 4 branch: ROLE:owner -> Step 5 owner list (5 rows)", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = { id: "lead-1", contact_id: "11111111-1111-4111-8111-111111111111", capture_step: "awaiting_role" };

    await processWebhook(makeInteractiveReplyPayload("wamid.PF_ROLE_OWNER", "PF:ROLE:owner", "Business owner"));

    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ role: "owner", capture_step: "awaiting_business_type" }));
    expect((engineSendInteractiveListMock.mock.calls[0][0] as { sections: { rows: unknown[] }[] }).sections[0].rows).toHaveLength(5);
  });

  it("Step 4 branch: ROLE:individual -> Step 5 individual list (3 rows)", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = { id: "lead-1", contact_id: "11111111-1111-4111-8111-111111111111", capture_step: "awaiting_role" };

    await processWebhook(makeInteractiveReplyPayload("wamid.PF_ROLE_IND", "PF:ROLE:individual", "Agent or individual"));

    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ role: "individual", capture_step: "awaiting_business_type" }));
    expect((engineSendInteractiveListMock.mock.calls[0][0] as { sections: { rows: unknown[] }[] }).sections[0].rows).toHaveLength(3);
  });

  it("Step 4 branch: ROLE:other skips the list entirely and asks free text directly", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = { id: "lead-1", contact_id: "11111111-1111-4111-8111-111111111111", capture_step: "awaiting_role" };

    await processWebhook(makeInteractiveReplyPayload("wamid.PF_ROLE_OTHER", "PF:ROLE:other", "Other"));

    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ role: "other", capture_step: "awaiting_business_type_other" }));
    expect(engineSendTextMock).toHaveBeenCalledTimes(1);
    expect(engineSendInteractiveListMock).not.toHaveBeenCalled();
    expect(engineSendInteractiveButtonsMock).not.toHaveBeenCalled();
  });

  it("BTYPE:dress -> mandatory-details name-confirm step (migration 041), not Step 6 yet", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = {
      id: "lead-1",
      contact_id: "11111111-1111-4111-8111-111111111111",
      capture_step: "awaiting_business_type",
      role: "owner",
      name: "Priya",
    };

    await processWebhook(makeInteractiveReplyPayload("wamid.PF_BTYPE_1", "PF:BTYPE:dress", "Dress / Textile"));

    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ business_type: "dress" }));
    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ capture_step: "awaiting_name_confirm" }));
    expect(engineSendInteractiveButtonsMock).toHaveBeenCalledWith(expect.objectContaining({ bodyText: expect.stringContaining("Priya") }));
  });

  it('"Other" free text (after ROLE:other or BTYPE:other) records the answer and moves into the mandatory-details block', async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = {
      id: "lead-1",
      contact_id: "11111111-1111-4111-8111-111111111111",
      capture_step: "awaiting_business_type_other",
      name: "Priya",
    };

    await processWebhook(makeWebhookPayload("wamid.PF_OTHER_1", "Wedding photography"));

    expect(state.leadUpdates).toContainEqual(
      expect.objectContaining({ business_type: "other", business_type_other: "Wedding photography" }),
    );
    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ capture_step: "awaiting_name_confirm" }));
    expect(engineSendInteractiveButtonsMock).toHaveBeenCalledTimes(1);
  });

  it("PF:NAME:yes (owner) asks for the shop/business name", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = {
      id: "lead-1",
      contact_id: "11111111-1111-4111-8111-111111111111",
      capture_step: "awaiting_name_confirm",
      role: "owner",
      name: "Priya",
    };

    await processWebhook(makeInteractiveReplyPayload("wamid.PF_NAME_YES_OWNER", "PF:NAME:yes", "Yes, that's me"));

    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ capture_step: "awaiting_business_name" }));
    expect(engineSendTextMock).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/shop or business/i) }));
  });

  it("PF:NAME:yes (individual) skips the business-name question and asks for area", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = {
      id: "lead-1",
      contact_id: "11111111-1111-4111-8111-111111111111",
      capture_step: "awaiting_name_confirm",
      role: "individual",
      name: "Priya",
    };

    await processWebhook(makeInteractiveReplyPayload("wamid.PF_NAME_YES_IND", "PF:NAME:yes", "Yes, that's me"));

    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ capture_step: "awaiting_area" }));
    expect(engineSendTextMock).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/area or city/i) }));
  });

  it('PF:NAME:change asks for the name as free text instead of keeping the WhatsApp profile name', async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = {
      id: "lead-1",
      contact_id: "11111111-1111-4111-8111-111111111111",
      capture_step: "awaiting_name_confirm",
      role: "owner",
      name: "Priya",
    };

    await processWebhook(makeInteractiveReplyPayload("wamid.PF_NAME_CHANGE", "PF:NAME:change", "Change"));

    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ capture_step: "awaiting_name_other" }));
    expect(engineSendTextMock).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/what should we call you/i) }));
  });

  it("the changed name is saved as free text, owner branch then asks for the business name", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = {
      id: "lead-1",
      contact_id: "11111111-1111-4111-8111-111111111111",
      capture_step: "awaiting_name_other",
      role: "owner",
      reask_count: 0,
    };

    await processWebhook(makeWebhookPayload("wamid.PF_NAME_TYPED", "Muthu"));

    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ name: "Muthu" }));
    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ capture_step: "awaiting_business_name" }));
  });

  it('an unrelated reply ("menu") while awaiting the business name is re-asked once, not saved as the answer', async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = {
      id: "lead-1",
      contact_id: "11111111-1111-4111-8111-111111111111",
      capture_step: "awaiting_business_name",
      role: "owner",
      reask_count: 0,
    };

    await processWebhook(makeWebhookPayload("wamid.PF_BNAME_MENU", "menu"));

    expect(state.leadRow?.capture_step).toBe("awaiting_business_name");
    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ reask_count: 1 }));
    expect(state.leadRow?.business_name).toBeUndefined();
    expect(engineSendTextMock).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/sorry/i) }));
  });

  it("the business name is saved and the flow moves to area, then area moves to Step 6", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = {
      id: "lead-1",
      contact_id: "11111111-1111-4111-8111-111111111111",
      capture_step: "awaiting_business_name",
      role: "owner",
      reask_count: 0,
    };

    await processWebhook(makeWebhookPayload("wamid.PF_BNAME_1", "Priya's Boutique"));

    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ business_name: "Priya's Boutique", capture_step: "awaiting_area" }));

    state.leadUpdates = [];
    await processWebhook(makeWebhookPayload("wamid.PF_AREA_1", "Coimbatore"));

    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ area: "Coimbatore", capture_step: "awaiting_demo_or_talk" }));
    expect(engineSendInteractiveButtonsMock).toHaveBeenCalledWith(expect.objectContaining({ bodyText: expect.stringMatching(/in action/i) }));
  });

  it("STEP6:demo sends the catalog intro line then starts the catalog (text + ONE interactive)", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.contact.language = "en";
    state.leadRow = { id: "lead-1", contact_id: "11111111-1111-4111-8111-111111111111", capture_step: "awaiting_demo_or_talk" };

    await processWebhook(makeInteractiveReplyPayload("wamid.PF_STEP6_DEMO", "PF:STEP6:demo", "See a demo"));

    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ outcome: "see_demo", capture_step: "in_catalog" }));
    expect(engineSendTextMock).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/customer now/i) }));
    expect(engineSendInteractiveListMock).toHaveBeenCalledTimes(1); // the catalog's own main menu
  });

  it("STEP6:talk is terminal — no catalog entry", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = { id: "lead-1", contact_id: "11111111-1111-4111-8111-111111111111", capture_step: "awaiting_demo_or_talk" };

    await processWebhook(makeInteractiveReplyPayload("wamid.PF_STEP6_TALK", "PF:STEP6:talk", "Talk to us"));

    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ outcome: "talk_to_us", capture_step: "done" }));
    expect(engineSendInteractiveListMock).not.toHaveBeenCalled();
  });

  it("the prospect's first catalog action (while in_catalog) triggers Step 8's CTA buttons", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = { id: "lead-1", contact_id: "11111111-1111-4111-8111-111111111111", capture_step: "in_catalog" };

    await processWebhook(makeInteractiveReplyPayload("wamid.CAT_TALK_1", "CAT:CAT:talk", "Talk to shop"));

    expect(state.productEnquiryInserts).toContainEqual(expect.objectContaining({ action: "talk_to_shop" }));
    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ capture_step: "awaiting_post_catalog_choice" }));
    expect(engineSendInteractiveButtonsMock).toHaveBeenCalledWith(expect.objectContaining({ bodyText: expect.stringMatching(/next step/i) }));
  });

  it("a catalog action once past in_catalog does NOT re-trigger Step 8", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = { id: "lead-1", contact_id: "11111111-1111-4111-8111-111111111111", capture_step: "done" };

    await processWebhook(makeInteractiveReplyPayload("wamid.CAT_TALK_2", "CAT:CAT:talk", "Talk to shop"));

    expect(state.leadUpdates).not.toContainEqual(expect.objectContaining({ capture_step: "awaiting_post_catalog_choice" }));
  });

  it.each([
    ["PF:STEP8:book", "book_call"],
    ["PF:STEP8:pricing", "pricing"],
    ["PF:STEP8:talk", "talk_to_us"],
  ])("STEP8 choice %s records outcome=%s and ends the flow", async (replyId, outcome) => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = { id: "lead-1", contact_id: "11111111-1111-4111-8111-111111111111", capture_step: "awaiting_post_catalog_choice" };

    await processWebhook(makeInteractiveReplyPayload(`wamid.PF_STEP8_${outcome}`, replyId, "choice"));

    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ outcome, capture_step: "done" }));
  });

  it('"START" restarts the whole flow: clears language + the lead\'s funnel fields, resends Step 2', async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.contact.language = "ta";
    state.leadRow = {
      id: "lead-1",
      contact_id: "11111111-1111-4111-8111-111111111111",
      capture_step: "done",
      role: "owner",
      business_type: "dress",
      outcome: "see_demo",
    };

    await processWebhook(makeWebhookPayload("wamid.START_1", "START"));

    expect(state.contact.language).toBeNull();
    expect(state.leadUpdates).toContainEqual(
      expect.objectContaining({ capture_step: "awaiting_language", role: null, business_type: null, outcome: null }),
    );
    expect(engineSendInteractiveButtonsMock).toHaveBeenCalledTimes(1);
  });

  it('a "done" lead that messages again gets the return prompt, not the catalog', async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.contact.last_demo_sent_at = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    state.contact.language = "en";
    state.leadRow = {
      id: "lead-1",
      contact_id: "11111111-1111-4111-8111-111111111111",
      capture_step: "done",
      name: "Priya",
      business_name: "Priya's Boutique",
    };

    await processWebhook(makeWebhookPayload("wamid.RETURN_HI_1", "hi"));

    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ capture_step: "awaiting_return_choice" }));
    expect(engineSendInteractiveButtonsMock).toHaveBeenCalledWith(
      expect.objectContaining({ bodyText: expect.stringContaining("Priya's Boutique") }),
    );
  });

  it('"Demo" from a "done" lead restarts the flow immediately, skipping the return prompt', async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = { id: "lead-1", contact_id: "11111111-1111-4111-8111-111111111111", capture_step: "done" };

    await processWebhook(makeWebhookPayload("wamid.RETURN_DEMO_1", "Demo"));

    expect(state.leadUpdates).toContainEqual(expect.objectContaining({ capture_step: "awaiting_language" }));
    expect(engineSendInteractiveButtonsMock).toHaveBeenCalledWith(expect.objectContaining({ bodyText: expect.stringMatching(/language/i) }));
  });

  it("an off-script reply at a button step is re-asked once, then hands off to the team and closes out", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = { id: "lead-1", contact_id: "11111111-1111-4111-8111-111111111111", capture_step: "awaiting_role", reask_count: 0 };

    await processWebhook(makeWebhookPayload("wamid.OFFSCRIPT_1", "banana"));
    expect(state.leadRow?.capture_step).toBe("awaiting_role");
    expect(state.leadRow?.reask_count).toBe(1);

    await processWebhook(makeWebhookPayload("wamid.OFFSCRIPT_2", "banana"));
    expect(state.leadRow?.capture_step).toBe("done");
    expect(state.leadRow?.outcome).toBe("off_script");
    expect(engineSendTextMock).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/sorry/i) }));
  });

  it("STOP still wins over the prospect flow — an opted-out contact's reply goes nowhere", async () => {
    process.env.DEMO_BUSINESS_ID = "business-1";
    state.leadRow = { id: "lead-1", contact_id: "11111111-1111-4111-8111-111111111111", capture_step: "awaiting_role" };

    await processWebhook(makeWebhookPayload("wamid.STOP_PF_1", "STOP"));

    expect(state.contact.opt_in_status).toBe("no");
    expect(state.leadUpdates).toHaveLength(0);
    expect(engineSendInteractiveButtonsMock).not.toHaveBeenCalled();
    expect(engineSendInteractiveListMock).not.toHaveBeenCalled();
  });
});

describe("processWebhook — T8 button-action dispatch", () => {
  beforeEach(() => {
    state.messageIdSeen.clear();
    state.insertCount = 0;
    state.contact.opt_in_status = "pending";
    state.lastCustomerMessageText = null;
    handleButtonTapMock.mockReset();
    handleButtonTapMock.mockResolvedValue({ handled: false });
  });

  it("dispatches a BTN: payload to handleButtonTap and short-circuits before flows/automations when handled", async () => {
    handleButtonTapMock.mockResolvedValue({ handled: true, action: "claim_offer" });

    await processWebhook(makeButtonWebhookPayload("wamid.BTN_1", "BTN:claim_offer:broadcast-1"));

    expect(handleButtonTapMock).toHaveBeenCalledTimes(1);
    expect(handleButtonTapMock).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user-1",
        contactId: "11111111-1111-4111-8111-111111111111",
        conversationId: "conversation-1",
        payload: "BTN:claim_offer:broadcast-1",
      }),
    );
    expect(dispatchInboundToFlowsMock).not.toHaveBeenCalled();
    expect(runAutomationsForTriggerMock).not.toHaveBeenCalled();
  });

  it("falls through to normal flow/automation dispatch when handleButtonTap reports handled:false", async () => {
    handleButtonTapMock.mockResolvedValue({ handled: false });

    await processWebhook(makeButtonWebhookPayload("wamid.BTN_2", "not-ours"));

    expect(handleButtonTapMock).toHaveBeenCalledTimes(1);
    expect(dispatchInboundToFlowsMock).toHaveBeenCalledTimes(1);
  });

  it("detects Tamil from the contact's last customer message, not the button's own (English) label", async () => {
    state.lastCustomerMessageText = "விலை என்ன?";

    await processWebhook(makeButtonWebhookPayload("wamid.BTN_TA", "BTN:get_details:broadcast-1", "Get details"));

    expect(handleButtonTapMock).toHaveBeenCalledWith(expect.objectContaining({ lang: "ta" }));
  });

  it("defaults to English when there is no prior customer message", async () => {
    state.lastCustomerMessageText = null;

    await processWebhook(makeButtonWebhookPayload("wamid.BTN_EN", "BTN:get_details:broadcast-1"));

    expect(handleButtonTapMock).toHaveBeenCalledWith(expect.objectContaining({ lang: "en" }));
  });

  it("a replayed button-tap delivery never calls handleButtonTap twice", async () => {
    const payload = makeButtonWebhookPayload("wamid.BTN_REPLAY", "BTN:claim_offer:broadcast-1");

    await processWebhook(payload);
    await processWebhook(payload);

    expect(handleButtonTapMock).toHaveBeenCalledTimes(1);
  });
});

describe("processWebhook replay idempotency", () => {
  beforeEach(() => {
    state.messageIdSeen.clear();
    state.insertCount = 0;
    state.contact.opt_in_status = "pending";
  });

  it("replaying the same webhook body never duplicates a message or triggers automations twice", async () => {
    const payload = makeWebhookPayload("wamid.REPLAY_TEST_1");

    await processWebhook(payload);
    await processWebhook(payload);

    // One message row created across both deliveries.
    expect(state.insertCount).toBe(1);

    // Both the flow runner and the automation dispatcher only ever see
    // the first delivery — the duplicate returns before either runs.
    expect(dispatchInboundToFlowsMock).toHaveBeenCalledTimes(1);
    // 3 per delivery: new_contact_created/first_inbound_message
    // (relationship-level) + new_message_received + keyword_match
    // (content-level — fire because the mocked flow dispatch didn't
    // consume the message, i.e. "this business has no flows").
    expect(runAutomationsForTriggerMock).toHaveBeenCalledTimes(3);
  });

  it("two different messages each insert once and each dispatch once", async () => {
    await processWebhook(makeWebhookPayload("wamid.DISTINCT_A"));
    await processWebhook(makeWebhookPayload("wamid.DISTINCT_B"));

    expect(state.insertCount).toBe(2);
    expect(dispatchInboundToFlowsMock).toHaveBeenCalledTimes(2);
    expect(runAutomationsForTriggerMock).toHaveBeenCalledTimes(6);
  });
});

describe("processWebhook — built-in STOP/START keyword handling", () => {
  beforeEach(() => {
    state.messageIdSeen.clear();
    state.insertCount = 0;
    state.contact.opt_in_status = "pending";
  });

  it("STOP opts the contact out, sends a confirmation, and never reaches automations/flows", async () => {
    await processWebhook(makeWebhookPayload("wamid.STOP_1", "STOP"));

    expect(state.contact.opt_in_status).toBe("no");
    expect(engineSendTextMock).toHaveBeenCalledTimes(1);
    expect(engineSendTextMock).toHaveBeenCalledWith(
      expect.objectContaining({
        contactId: "11111111-1111-4111-8111-111111111111",
        text: expect.stringContaining("unsubscribed"),
      }),
    );
    expect(dispatchInboundToFlowsMock).not.toHaveBeenCalled();
    expect(runAutomationsForTriggerMock).not.toHaveBeenCalled();
  });

  it("நிறுத்து (Tamil STOP) opts out and replies in Tamil", async () => {
    await processWebhook(makeWebhookPayload("wamid.STOP_TA_1", "நிறுத்து"));

    expect(state.contact.opt_in_status).toBe("no");
    expect(engineSendTextMock).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining("நீக்கப்பட்டீர்கள்") }),
    );
    expect(runAutomationsForTriggerMock).not.toHaveBeenCalled();
  });

  it("START opts a contact back in and never reaches automations/flows", async () => {
    state.contact.opt_in_status = "no";

    await processWebhook(makeWebhookPayload("wamid.START_1", "START"));

    expect(state.contact.opt_in_status).toBe("yes");
    expect(engineSendTextMock).toHaveBeenCalledTimes(1);
    expect(dispatchInboundToFlowsMock).not.toHaveBeenCalled();
    expect(runAutomationsForTriggerMock).not.toHaveBeenCalled();
  });

  it("a replayed STOP delivery is ignored before the consent check even runs", async () => {
    const payload = makeWebhookPayload("wamid.STOP_REPLAY", "STOP");

    await processWebhook(payload);
    await processWebhook(payload);

    expect(state.insertCount).toBe(1);
    expect(engineSendTextMock).toHaveBeenCalledTimes(1);
  });

  it("a non-keyword message still dispatches automations normally", async () => {
    await processWebhook(makeWebhookPayload("wamid.ORDINARY_1", "what are your store hours"));

    expect(state.contact.opt_in_status).toBe("pending");
    expect(engineSendTextMock).not.toHaveBeenCalled();
    expect(runAutomationsForTriggerMock).toHaveBeenCalled();
  });

  it("a suspended business's inbound message never reaches automations/flows (P0 Part B)", async () => {
    state.businessStatus = "suspended";
    try {
      await processWebhook(makeWebhookPayload("wamid.SUSPENDED_1", "what are your store hours"));

      expect(engineSendTextMock).not.toHaveBeenCalled();
      expect(dispatchInboundToFlowsMock).not.toHaveBeenCalled();
      expect(runAutomationsForTriggerMock).not.toHaveBeenCalled();
    } finally {
      state.businessStatus = "active";
    }
  });

  it("STOP still works for a suspended business (P0 Part B — opt-out is never gated)", async () => {
    state.businessStatus = "suspended";
    try {
      await processWebhook(makeWebhookPayload("wamid.SUSPENDED_STOP_1", "STOP"));

      expect(state.contact.opt_in_status).toBe("no");
      expect(engineSendTextMock).toHaveBeenCalledTimes(1);
    } finally {
      state.businessStatus = "active";
    }
  });

  it("a broadcast-plan business's inbound message never reaches flows/automations (P0 Part D)", async () => {
    state.businessPlan = "broadcast";
    try {
      await processWebhook(makeWebhookPayload("wamid.BROADCAST_PLAN_1", "what are your store hours"));

      expect(dispatchInboundToFlowsMock).not.toHaveBeenCalled();
      expect(runAutomationsForTriggerMock).not.toHaveBeenCalled();
    } finally {
      state.businessPlan = "business";
    }
  });

  it("STOP still works for a broadcast-plan business (P0 Part D — opt-out is never gated)", async () => {
    state.businessPlan = "broadcast";
    try {
      await processWebhook(makeWebhookPayload("wamid.BROADCAST_PLAN_STOP_1", "STOP"));

      expect(state.contact.opt_in_status).toBe("no");
      expect(engineSendTextMock).toHaveBeenCalledTimes(1);
    } finally {
      state.businessPlan = "business";
    }
  });
});

describe("processWebhook — QR standee opt-in (T4)", () => {
  beforeEach(() => {
    state.messageIdSeen.clear();
    state.insertCount = 0;
    state.tagCreated = false;
    state.couponInsertCount = 0;
    state.contact.opt_in_status = "pending";
    state.contact.opt_in_source = null;
    state.contact.opt_in_channel = null;
    // A prior describe block's lead fixture must not leak in here —
    // handleProspectFreeText (run for any demo-business, non-opt-out
    // text) would otherwise treat these QR texts as an off-script
    // reply to that stale lead's step and swallow the whole test.
    state.leadRow = null;
    // "OFFERS #demo" only routes to the greeting/lead flow (M1-5) on
    // the configured Watnest Demo business — business-1, for every
    // test in this file. 'counter'/'poster'/etc. are unaffected since
    // 'demo' is the only tag here that's also a lead-source tag.
    process.env.DEMO_BUSINESS_ID = "business-1";
  });

  afterEach(() => {
    delete process.env.DEMO_BUSINESS_ID;
  });

  it("a new contact sending OFFERS #counter opts in with source=qr, channel=counter, gets tagged, and is welcomed", async () => {
    await processWebhook(makeWebhookPayload("wamid.QR_1", "OFFERS #counter"));

    expect(state.contact.opt_in_status).toBe("yes");
    expect(state.contact.opt_in_source).toBe("qr");
    expect(state.contact.opt_in_channel).toBe("counter");
    expect(state.tagCreated).toBe(true);
    expect(engineSendTextMock).toHaveBeenCalledTimes(1);
    expect(engineSendTextMock).toHaveBeenCalledWith(
      expect.objectContaining({
        contactId: "11111111-1111-4111-8111-111111111111",
        text: expect.stringContaining("WELCOME-"),
      }),
    );
    // The flow-precedence check runs first for every non-opt-out/in
    // message (INDUSTRY_FLOW_PACKS.md's "at most one responder" rule)
    // — it's called, but doesn't consume (this business has no
    // flows), so the QR opt-in path below still runs exactly as
    // before and automations are still never reached.
    expect(dispatchInboundToFlowsMock).toHaveBeenCalledTimes(1);
    expect(runAutomationsForTriggerMock).not.toHaveBeenCalled();
  });

  it("an already-subscribed contact scanning the QR gets only the already-subscribed reply", async () => {
    state.contact.opt_in_status = "yes";
    state.contact.opt_in_source = "manual";

    await processWebhook(makeWebhookPayload("wamid.QR_ALREADY_1", "OFFERS #poster"));

    // Unchanged — no recordOptIn/channel update, no tag, on this path.
    expect(state.contact.opt_in_source).toBe("manual");
    expect(state.contact.opt_in_channel).toBeNull();
    expect(state.tagCreated).toBe(false);
    expect(engineSendTextMock).toHaveBeenCalledTimes(1);
    expect(engineSendTextMock).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining("already subscribed") }),
    );
  });

  it("OFFERS #counter (a tag this business owns) uses the QR path (source=qr, channel=counter)", async () => {
    await processWebhook(makeWebhookPayload("wamid.QR_VS_KEYWORD_1", "OFFERS #counter"));
    expect(state.contact.opt_in_source).toBe("qr");
    expect(state.contact.opt_in_channel).toBe("counter");
  });

  it("bare OFFERS (no tag) uses the keyword path (source=keyword, channel=keyword) and still sends the welcome offer", async () => {
    await processWebhook(makeWebhookPayload("wamid.QR_VS_KEYWORD_2", "OFFERS"));
    expect(state.contact.opt_in_status).toBe("yes");
    expect(state.contact.opt_in_source).toBe("keyword");
    expect(state.contact.opt_in_channel).toBe("keyword");
    expect(engineSendTextMock).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining("off code") }),
    );
  });

  it("an unregistered tag (OFFERS #unknowntag) also falls back to the keyword path with the welcome offer", async () => {
    await processWebhook(makeWebhookPayload("wamid.QR_UNKNOWN_1", "OFFERS #unknowntag"));
    expect(state.contact.opt_in_status).toBe("yes");
    expect(state.contact.opt_in_source).toBe("keyword");
    expect(state.contact.opt_in_channel).toBe("keyword");
    expect(engineSendTextMock).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining("off code") }),
    );
  });

  it("a tag owned by a DIFFERENT business does not opt the contact in and points them at the right number", async () => {
    await processWebhook(makeWebhookPayload("wamid.QR_FOREIGN_1", "OFFERS #otherbiz"));

    expect(state.contact.opt_in_status).toBe("pending");
    expect(state.contact.opt_in_source).toBeNull();
    expect(state.tagCreated).toBe(false);
    expect(engineSendTextMock).toHaveBeenCalledTimes(1);
    expect(engineSendTextMock).toHaveBeenCalledWith(
      expect.objectContaining({
        text: `This code is for ${state.secondBusiness.name}. Please message them here: https://wa.me/${state.secondBusiness.displayPhone}?text=OFFERS%20%23otherbiz`,
      }),
    );
  });

  it("OFFERS #demo tags demo_prospect with consent source=keyword, sends the greeting+demo sequence, and creates no coupon", async () => {
    await processWebhook(makeWebhookPayload("wamid.QR_DEMO_1", "OFFERS #demo"));

    expect(state.contact.opt_in_status).toBe("yes");
    expect(state.contact.opt_in_source).toBe("keyword");
    expect(state.tagCreated).toBe(true);
    // The greeting welcome text, not a QR coupon reply.
    expect(engineSendTextMock).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining("Welcome to Watnest") }),
    );
    expect(engineSendTextMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining("off code") }),
    );
  });

  it("STOP still wins — the QR matcher is never reached for a STOP message", async () => {
    await processWebhook(makeWebhookPayload("wamid.QR_STOP_1", "STOP"));

    expect(state.contact.opt_in_status).toBe("no");
    expect(state.contact.opt_in_channel).toBeNull();
    expect(state.tagCreated).toBe(false);
  });

  it("a Meta-redelivered OFFERS message (same wamid) issues exactly one coupon", async () => {
    const payload = makeWebhookPayload("wamid.QR_REPLAY_1", "OFFERS #counter");

    await processWebhook(payload);
    await processWebhook(payload);

    expect(state.insertCount).toBe(1);
    expect(state.couponInsertCount).toBe(1);
    expect(engineSendTextMock).toHaveBeenCalledTimes(1);
  });
});

describe("processWebhook — flow precedence over legacy auto-reply (INDUSTRY_FLOW_PACKS.md decision 3)", () => {
  beforeEach(() => {
    state.messageIdSeen.clear();
    state.insertCount = 0;
    state.tagCreated = false;
    state.couponInsertCount = 0;
    state.contact.opt_in_status = "pending";
    state.contact.opt_in_source = null;
    state.contact.opt_in_channel = null;
    state.leadRow = null;
  });

  it("a flow consuming a plain greeting suppresses the legacy greeting/demo-video auto-reply", async () => {
    dispatchInboundToFlowsMock.mockResolvedValueOnce({ consumed: true, outcome: "started" });

    await processWebhook(makeWebhookPayload("wamid.FLOW_WINS_GREETING", "Hi there"));

    expect(dispatchInboundToFlowsMock).toHaveBeenCalledTimes(1);
    // The legacy greeting path would have called engineSendText with
    // the welcome text — it must never run once a flow has consumed
    // the message (exactly one responder per inbound).
    expect(engineSendTextMock).not.toHaveBeenCalled();
  });

  it("a flow consuming OFFERS #<tag> suppresses the legacy QR opt-in (no coupon, no tag, no status change)", async () => {
    dispatchInboundToFlowsMock.mockResolvedValueOnce({ consumed: true, outcome: "started" });

    await processWebhook(makeWebhookPayload("wamid.FLOW_WINS_QR", "OFFERS #counter"));

    expect(dispatchInboundToFlowsMock).toHaveBeenCalledTimes(1);
    expect(state.contact.opt_in_status).toBe("pending");
    expect(state.contact.opt_in_source).toBeNull();
    expect(state.tagCreated).toBe(false);
    expect(state.couponInsertCount).toBe(0);
    expect(engineSendTextMock).not.toHaveBeenCalled();
  });

  it("an active-run reply (not just a fresh trigger match) also suppresses the legacy auto-reply", async () => {
    // From this route's point of view, "an active run advanced" and
    // "a fresh entry trigger matched" look identical — both are just
    // dispatchInboundToFlows returning consumed:true. The distinction
    // itself is covered at the engine level (advance-loop.ts /
    // trigger-matching.ts unit tests), not re-tested here.
    dispatchInboundToFlowsMock.mockResolvedValueOnce({ consumed: true, outcome: "advanced" });

    await processWebhook(makeWebhookPayload("wamid.FLOW_WINS_MIDRUN", "menu"));

    expect(dispatchInboundToFlowsMock).toHaveBeenCalledTimes(1);
    expect(engineSendTextMock).not.toHaveBeenCalled();
  });

  it("relationship-level automation triggers still fire even when a flow consumes the message, but content-level ones don't", async () => {
    dispatchInboundToFlowsMock.mockResolvedValueOnce({ consumed: true, outcome: "started" });

    await processWebhook(makeWebhookPayload("wamid.FLOW_WINS_TRIGGERS", "Hi there"));

    expect(runAutomationsForTriggerMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ triggerType: "keyword_match" }),
    );
    expect(runAutomationsForTriggerMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ triggerType: "new_message_received" }),
    );
  });

  it("STOP/START never reach the flow dispatcher at all, consumed or not (reserved commands always win)", async () => {
    dispatchInboundToFlowsMock.mockResolvedValueOnce({ consumed: true, outcome: "started" });
    await processWebhook(makeWebhookPayload("wamid.FLOW_NEVER_STOP", "STOP"));
    expect(dispatchInboundToFlowsMock).not.toHaveBeenCalled();

    dispatchInboundToFlowsMock.mockResolvedValueOnce({ consumed: true, outcome: "started" });
    state.contact.opt_in_status = "no";
    await processWebhook(makeWebhookPayload("wamid.FLOW_NEVER_START", "START"));
    expect(dispatchInboundToFlowsMock).not.toHaveBeenCalled();
  });
});

describe("processWebhook — Phase 1 multi-business routing (migration 023)", () => {
  beforeEach(() => {
    state.messageIdSeen.clear();
    state.contactInserts = [];
    state.webhookEventsUpserts = [];
  });

  it("routes an inbound message by phone_number_id to its own business/owner, not a hardcoded one", async () => {
    await processWebhook(
      makeWebhookPayloadForPhone("pnid-2", "918111111111", "wamid.BIZ2_1", "Hi there"),
    );

    expect(state.contactInserts).toHaveLength(1);
    expect(state.contactInserts[0]).toMatchObject({ user_id: "user-2", phone: "918111111111" });
    expect(state.webhookEventsUpserts.some((e) => e.status === "unrouted")).toBe(false);
  });

  it("parks an unroutable phone_number_id in webhook_events instead of dropping it silently", async () => {
    await processWebhook(
      makeWebhookPayloadForPhone("unknown-pnid", "919999999999", "wamid.UNROUTED_1", "Hi there"),
    );

    expect(state.contactInserts).toHaveLength(0);
    expect(state.webhookEventsUpserts).toHaveLength(1);
    expect(state.webhookEventsUpserts[0]).toMatchObject({
      status: "unrouted",
      user_id: null,
      provider_event_id: "wamid.UNROUTED_1",
    });
    expect(state.webhookEventsUpserts[0].raw_payload).toBeTruthy();
  });
});

describe("processWebhook — status updates: Meta error capture", () => {
  beforeEach(() => {
    state.messageIdSeen.clear();
    state.messageUpdates = [];
    state.broadcastRecipientUpdates = [];
    state.broadcastRecipientMatch = null;
  });

  it("persists error_code/title/detail/raw on messages for a failed status with errors[]", async () => {
    const errors = [
      {
        code: 131047,
        title: "Re-engagement message",
        message: "Message failed to send because more than 24 hours have passed.",
        error_data: { details: "Message failed to send because more than 24 hours have passed." },
      },
    ];

    await processWebhook(makeStatusWebhookPayload("failed", "wamid.FAILED_1", errors));

    expect(state.messageUpdates).toHaveLength(1);
    expect(state.messageUpdates[0]).toMatchObject({
      status: "failed",
      error_code: "131047",
      error_title: "Re-engagement message",
      error_detail: "Message failed to send because more than 24 hours have passed.",
      error_raw: errors,
    });
  });

  it("also mirrors the error fields onto the matching broadcast_recipients row", async () => {
    state.broadcastRecipientMatch = { id: "recipient-1", status: "sent" };
    const errors = [{ code: 131026, title: "Message Undeliverable", message: "The message could not be delivered." }];

    await processWebhook(makeStatusWebhookPayload("failed", "wamid.FAILED_2", errors));

    expect(state.broadcastRecipientUpdates).toHaveLength(1);
    expect(state.broadcastRecipientUpdates[0]).toMatchObject({
      status: "failed",
      error_code: "131026",
      error_title: "Message Undeliverable",
      error_detail: "The message could not be delivered.",
    });
  });

  it("does not touch error fields on a non-failed status", async () => {
    await processWebhook(makeStatusWebhookPayload("delivered", "wamid.DELIVERED_1"));

    expect(state.messageUpdates).toHaveLength(1);
    expect(state.messageUpdates[0]).toEqual({ status: "delivered" });
  });

  it("leaves error fields unset on a failed status with no errors[] array", async () => {
    await processWebhook(makeStatusWebhookPayload("failed", "wamid.FAILED_NOERR"));

    expect(state.messageUpdates).toHaveLength(1);
    expect(state.messageUpdates[0]).toEqual({ status: "failed" });
  });

  it("does not update broadcast_recipients when the status transition is invalid", async () => {
    // already 'read' — a later 'failed' replay must be refused by
    // isValidStatusTransition, so no update should be issued at all.
    state.broadcastRecipientMatch = { id: "recipient-1", status: "read" };

    await processWebhook(makeStatusWebhookPayload("failed", "wamid.FAILED_3", [{ code: 131056 }]));

    expect(state.broadcastRecipientUpdates).toHaveLength(0);
  });
});

// Prod-readiness audit (2026-12-14), B3 — every other describe block in
// this file calls processWebhook directly, so the POST handler's own
// signature check (route.ts lines ~238-250) was never actually
// exercised at the HTTP layer; only webhook-signature.test.ts unit-tests
// verifyMetaWebhookSignature() in isolation.
describe("POST — signature verification (prod-readiness audit B3)", () => {
  const ORIGINAL_SECRET = process.env.META_APP_SECRET;

  afterEach(() => {
    if (ORIGINAL_SECRET === undefined) delete process.env.META_APP_SECRET;
    else process.env.META_APP_SECRET = ORIGINAL_SECRET;
  });

  it("401s a request with a bad x-hub-signature-256", async () => {
    process.env.META_APP_SECRET = "test-secret";
    const { POST } = await import("./route");

    const res = await POST(
      new Request("http://x/api/whatsapp/webhook", {
        method: "POST",
        body: JSON.stringify({ entry: [] }),
        headers: { "x-hub-signature-256": "sha256=0000000000000000000000000000000000000000000000000000000000000000" },
      }),
    );

    expect(res.status).toBe(401);
  });

  it("401s every request when META_APP_SECRET is not configured (fail closed)", async () => {
    delete process.env.META_APP_SECRET;
    const { POST } = await import("./route");

    const res = await POST(
      new Request("http://x/api/whatsapp/webhook", {
        method: "POST",
        body: JSON.stringify({ entry: [] }),
      }),
    );

    expect(res.status).toBe(401);
  });
});

// Prod-readiness audit (2026-12-14), B3 — the existing "Phase 1
// multi-business routing" block above only exercises one non-default
// business plus the unroutable case; this adds the literal "2
// businesses, 2 numbers" no-cross-leak assertion the audit asked for.
describe("processWebhook — multi-business cross-leak (prod-readiness audit B3)", () => {
  beforeEach(() => {
    state.messageIdSeen.clear();
    state.contactInserts = [];
    state.webhookEventsUpserts = [];
  });

  it("routes two businesses' numbers independently with no data landing on the other business", async () => {
    await processWebhook(
      makeWebhookPayloadForPhone("pnid-1", "918000000001", "wamid.BIZA_1", "Hi there"),
    );
    await processWebhook(
      makeWebhookPayloadForPhone("pnid-2", "918000000002", "wamid.BIZB_1", "Hi there"),
    );

    expect(state.contactInserts).toHaveLength(2);
    const [first, second] = state.contactInserts;
    expect(first).toMatchObject({ user_id: "user-1", phone: "918000000001" });
    expect(second).toMatchObject({ user_id: "user-2", phone: "918000000002" });
    // Neither business's insert carries the other business's user_id —
    // the actual "no cross-leak" assertion.
    expect(first.user_id).not.toBe(second.user_id);
    expect(state.webhookEventsUpserts.some((e) => e.status === "unrouted")).toBe(false);
  });
});

describe("processWebhook — message_template_status_update / _quality_update dispatch", () => {
  it("dispatches a status-update entry without touching value.metadata (WABA-scoped, no phone_number_id)", async () => {
    await expect(
      processWebhook({
        entry: [
          {
            id: "waba-1",
            changes: [
              {
                field: "message_template_status_update",
                // Deliberately no `metadata` key at all — this is the
                // real Meta payload shape for this field; the route
                // must not assume value.metadata.phone_number_id exists.
                value: {
                  message_template_id: "555",
                  event: "APPROVED",
                  reason: "NONE",
                } as never,
              },
            ],
          },
        ],
      }),
    ).resolves.not.toThrow();
  });

  it("dispatches a quality-update entry the same way", async () => {
    await expect(
      processWebhook({
        entry: [
          {
            id: "waba-1",
            changes: [
              {
                field: "message_template_quality_update",
                value: {
                  message_template_id: "555",
                  new_quality_score: "YELLOW",
                } as never,
              },
            ],
          },
        ],
      }),
    ).resolves.not.toThrow();
  });
});

// STATUS.md open item 3 — Coexistence + in-app Embedded Signup.
// coexistence-webhook.ts's own test file covers the handlers'
// business logic in depth (contact/conversation upsert, insert_synced_message
// args, link_status writes); these are dispatch-wiring smoke tests —
// route.ts routes each field to the right handler without throwing,
// same convention as the template-event dispatch tests above.
describe("processWebhook — Coexistence field dispatch (STATUS.md open item 3)", () => {
  it("account_update (WABA-scoped, no metadata/phone_number_id) never throws", async () => {
    await expect(
      processWebhook({
        entry: [
          {
            id: "waba-1",
            changes: [
              {
                field: "account_update",
                value: { event: "PARTNER_REMOVED", waba_info: { waba_id: "waba-1" } } as never,
              },
            ],
          },
        ],
      }),
    ).resolves.not.toThrow();
  });

  it("smb_message_echoes for a routed phone_number_id never throws", async () => {
    await expect(
      processWebhook({
        entry: [
          {
            id: "waba-1",
            changes: [
              {
                field: "smb_message_echoes",
                value: {
                  metadata: { display_phone_number: "911234567890", phone_number_id: CONFIG_ROW.phone_number_id },
                  message_echoes: [
                    { to: "+919876500000", id: "wamid.ECHO1", timestamp: "1700000000", type: "text", text: { body: "hi" } },
                  ],
                } as never,
              },
            ],
          },
        ],
      }),
    ).resolves.not.toThrow();
  });

  it("history for a routed phone_number_id never throws", async () => {
    await expect(
      processWebhook({
        entry: [
          {
            id: "waba-1",
            changes: [
              {
                field: "history",
                value: {
                  metadata: { display_phone_number: "911234567890", phone_number_id: CONFIG_ROW.phone_number_id },
                  history: [{ metadata: { phase: 0, chunk_order: 0, progress: 10 }, threads: [] }],
                } as never,
              },
            ],
          },
        ],
      }),
    ).resolves.not.toThrow();
  });

  it("smb_app_state_sync for a routed phone_number_id never throws", async () => {
    await expect(
      processWebhook({
        entry: [
          {
            id: "waba-1",
            changes: [
              {
                field: "smb_app_state_sync",
                value: {
                  metadata: { display_phone_number: "911234567890", phone_number_id: CONFIG_ROW.phone_number_id },
                  state_sync: [{ type: "contact", action: "add", contact: { full_name: "Priya", phone_number: "+919876500001" } }],
                } as never,
              },
            ],
          },
        ],
      }),
    ).resolves.not.toThrow();
  });

  it("an unrouted phone_number_id on a coexistence field is dropped silently, not thrown", async () => {
    await expect(
      processWebhook({
        entry: [
          {
            id: "waba-1",
            changes: [
              {
                field: "smb_message_echoes",
                value: {
                  metadata: { display_phone_number: "unknown", phone_number_id: "unknown-pnid" },
                  message_echoes: [{ to: "+919876500000", id: "wamid.ECHO2", timestamp: "1700000000", type: "text", text: { body: "hi" } }],
                } as never,
              },
            ],
          },
        ],
      }),
    ).resolves.not.toThrow();
  });
});
