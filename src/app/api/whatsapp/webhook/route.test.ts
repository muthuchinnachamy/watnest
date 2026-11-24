import { describe, it, expect, vi, beforeEach } from "vitest";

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
  },
  // Tracks whether findOrCreateTag's insert path has run for this test
  // — the fake "tags" table below has no real rows, just this flag.
  tagCreated: false,
  // T8 — content_text of the contact's most recent customer-sent
  // message, read by the webhook's button-tap language detection.
  // Doubles as the `messages` table's canned `data` payload; the
  // prior-inbound-count check on the same table reads `.count`
  // instead, off the same canned object (see the "messages" case).
  lastCustomerMessageText: null as string | null,
  // Phase 1 — a second business/number, used to prove routing by
  // phone_number_id actually resolves a different business/owner,
  // not a hardcoded one.
  secondBusiness: {
    phoneNumberId: "pnid-2",
    businessId: "business-2",
    ownerUserId: "user-2",
  },
  contactInserts: [] as Record<string, unknown>[],
  webhookEventsUpserts: [] as Record<string, unknown>[],
}));

const runAutomationsForTriggerMock = vi.hoisted(() => vi.fn(async () => {}));
const dispatchInboundToFlowsMock = vi.hoisted(() =>
  vi.fn(async () => ({ consumed: true, outcome: "mocked" })),
);
const engineSendTextMock = vi.hoisted(() =>
  vi.fn(async () => ({ whatsapp_message_id: "wamid.CONFIRMATION" })),
);
const handleButtonTapMock = vi.hoisted(() =>
  vi.fn(async (): Promise<{ handled: boolean; action?: string }> => ({ handled: false })),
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
          const obj: Chainable = {
            select: () => obj,
            eq: (...args: unknown[]) => {
              const [col, val] = args as [string, unknown];
              if (col === "phone_number_id") filterPhoneNumberId = val as string;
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
              return Promise.resolve({ data, error: null }).then(resolve, reject);
            },
          };
          return obj;
        }
        case "business_users": {
          let filterBusinessId: string | undefined;
          const obj: Chainable = {
            select: () => obj,
            eq: (...args: unknown[]) => {
              const [col, val] = args as [string, unknown];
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
              const userId =
                filterBusinessId === state.secondBusiness.businessId
                  ? state.secondBusiness.ownerUserId
                  : "user-1";
              return Promise.resolve({ data: { user_id: userId }, error: null }).then(resolve, reject);
            },
          };
          return obj;
        }
        case "businesses":
          return chainable({ data: { name: "Test Shop" }, error: null });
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
            update: () => obj,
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
        case "messages":
          // Two different shapes read off this one canned object: the
          // prior-inbound-count check reads `.count`; the T8 button-tap
          // language-detection lookup reads `.data` (as a single row,
          // since that call chains .maybeSingle()). Both coexist here
          // since each call site only destructures the field it wants.
          return chainable({
            count: 0,
            data: state.lastCustomerMessageText
              ? { content_text: state.lastCustomerMessageText }
              : null,
            error: null,
          });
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
        case "broadcast_recipients":
          return chainable({ data: [], error: null });
        case "consent_settings":
          // No row → resolveConsentSettings falls back to the
          // platform defaults.
          return chainable({ data: null, error: null });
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
    expect(runAutomationsForTriggerMock).toHaveBeenCalledTimes(1);
  });

  it("two different messages each insert once and each dispatch once", async () => {
    await processWebhook(makeWebhookPayload("wamid.DISTINCT_A"));
    await processWebhook(makeWebhookPayload("wamid.DISTINCT_B"));

    expect(state.insertCount).toBe(2);
    expect(dispatchInboundToFlowsMock).toHaveBeenCalledTimes(2);
    expect(runAutomationsForTriggerMock).toHaveBeenCalledTimes(2);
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
});

describe("processWebhook — QR standee opt-in (T4)", () => {
  beforeEach(() => {
    state.messageIdSeen.clear();
    state.insertCount = 0;
    state.tagCreated = false;
    state.contact.opt_in_status = "pending";
    state.contact.opt_in_source = null;
    state.contact.opt_in_channel = null;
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
    expect(dispatchInboundToFlowsMock).not.toHaveBeenCalled();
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

  it("OFFERS #counter uses the QR path (source=qr) while bare OFFERS uses the keyword path (source=keyword, no channel)", async () => {
    await processWebhook(makeWebhookPayload("wamid.QR_VS_KEYWORD_1", "OFFERS #counter"));
    expect(state.contact.opt_in_source).toBe("qr");
    expect(state.contact.opt_in_channel).toBe("counter");

    state.contact.opt_in_status = "pending";
    state.contact.opt_in_source = null;
    state.contact.opt_in_channel = null;

    await processWebhook(makeWebhookPayload("wamid.QR_VS_KEYWORD_2", "OFFERS"));
    expect(state.contact.opt_in_status).toBe("yes");
    expect(state.contact.opt_in_source).toBe("keyword");
    expect(state.contact.opt_in_channel).toBeNull();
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
