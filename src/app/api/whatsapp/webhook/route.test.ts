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
  },
}));

const runAutomationsForTriggerMock = vi.hoisted(() => vi.fn(async () => {}));
const dispatchInboundToFlowsMock = vi.hoisted(() =>
  vi.fn(async () => ({ consumed: true, outcome: "mocked" })),
);
const engineSendTextMock = vi.hoisted(() =>
  vi.fn(async () => ({ whatsapp_message_id: "wamid.CONFIRMATION" })),
);

vi.mock("@/lib/automations/engine", () => ({
  runAutomationsForTrigger: runAutomationsForTriggerMock,
}));

vi.mock("@/lib/flows/engine", () => ({
  dispatchInboundToFlows: dispatchInboundToFlowsMock,
}));

// The consent-keyword confirmation send (src/lib/contacts/consent-webhook.ts)
// goes through engineSendText, which does its own contact/config lookups
// and a real Meta API call — out of scope for these tests, which only
// care about the consent-event side effect and the dispatch gate.
vi.mock("@/lib/automations/meta-send", () => ({
  engineSendText: engineSendTextMock,
  engineSendTemplate: vi.fn(),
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
        case "contacts":
          // Reflects the current (possibly consent-mutated) status —
          // findOrCreateContact's existing-contact lookup reads this.
          return chainable({ data: [state.contact], error: null });
        case "conversations":
          return chainable({ data: CONVERSATION_ROW, error: null });
        case "messages":
          // Only query touching `messages` left in the hot path is the
          // prior-inbound-count check; the actual insert now goes
          // through rpc('insert_inbound_message', ...) below.
          return chainable({ count: 0, error: null });
        case "webhook_events":
          return chainable({ error: null });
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
