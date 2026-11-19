import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Contact } from "@/types";
import { recordOptIn, recordOptOut, CONSENT_SOURCES } from "./consent";

const CONTACT_ID = "11111111-1111-4111-8111-111111111111";

const fakeContact: Contact = {
  id: CONTACT_ID,
  user_id: "user-1",
  phone: "+919876543210",
  opt_in_status: "yes",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

function fakeClient(rpc: ReturnType<typeof vi.fn>) {
  return { rpc } as unknown as SupabaseClient;
}

describe("CONSENT_SOURCES", () => {
  it("matches the contacts_opt_in_source_check / contact_consent_events_source_check constraints in migration 013", () => {
    expect(CONSENT_SOURCES).toEqual([
      "qr",
      "link",
      "keyword",
      "broadcast_yes",
      "import",
      "manual",
      "bill",
      "referral",
    ]);
  });
});

describe("recordOptIn", () => {
  it("calls record_consent_event with event=opt_in and the given fields", async () => {
    const rpc = vi.fn(async () => ({ data: fakeContact, error: null }));
    const client = fakeClient(rpc);

    const result = await recordOptIn(client, {
      contactId: CONTACT_ID,
      source: "manual",
      consentText: "Agreed in-store to receive offers on WhatsApp",
    });

    expect(result).toEqual(fakeContact);
    expect(rpc).toHaveBeenCalledWith("record_consent_event", {
      p_contact_id: CONTACT_ID,
      p_event: "opt_in",
      p_source: "manual",
      p_consent_text: "Agreed in-store to receive offers on WhatsApp",
      p_raw_message_id: null,
      p_channel: null,
    });
  });

  it("passes rawMessageId through when provided (e.g. a future YES-reply handler)", async () => {
    const rpc = vi.fn(async () => ({ data: fakeContact, error: null }));
    const client = fakeClient(rpc);

    await recordOptIn(client, {
      contactId: CONTACT_ID,
      source: "broadcast_yes",
      consentText: "Replied YES",
      rawMessageId: "wamid.ABC123",
    });

    expect(rpc).toHaveBeenCalledWith(
      "record_consent_event",
      expect.objectContaining({ p_raw_message_id: "wamid.ABC123" }),
    );
  });

  it("passes channel through for QR standee opt-ins (T4)", async () => {
    const rpc = vi.fn(async () => ({ data: fakeContact, error: null }));
    const client = fakeClient(rpc);

    await recordOptIn(client, {
      contactId: CONTACT_ID,
      source: "qr",
      channel: "counter",
      consentText: "OFFERS #counter",
    });

    expect(rpc).toHaveBeenCalledWith(
      "record_consent_event",
      expect.objectContaining({ p_source: "qr", p_channel: "counter" }),
    );
  });

  it("rejects an invalid contactId before ever calling the RPC", async () => {
    const rpc = vi.fn(async () => ({ data: fakeContact, error: null }));
    const client = fakeClient(rpc);

    await expect(
      recordOptIn(client, {
        contactId: "not-a-uuid",
        source: "manual",
        consentText: "x",
      }),
    ).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects a source outside CONSENT_SOURCES", async () => {
    const rpc = vi.fn(async () => ({ data: fakeContact, error: null }));
    const client = fakeClient(rpc);

    await expect(
      recordOptIn(client, {
        contactId: CONTACT_ID,
        // @ts-expect-error — intentionally invalid to test runtime validation
        source: "carrier_pigeon",
        consentText: "x",
      }),
    ).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects blank consent text", async () => {
    const rpc = vi.fn(async () => ({ data: fakeContact, error: null }));
    const client = fakeClient(rpc);

    await expect(
      recordOptIn(client, {
        contactId: CONTACT_ID,
        source: "manual",
        consentText: "   ",
      }),
    ).rejects.toThrow();
  });

  it("surfaces the Postgres error when the RPC fails (e.g. contact not owned by caller)", async () => {
    const rpc = vi.fn(async () => ({
      data: null,
      error: { message: "record_consent_event: contact not found or not owned by caller" },
    }));
    const client = fakeClient(rpc);

    await expect(
      recordOptIn(client, { contactId: CONTACT_ID, source: "qr", consentText: "x" }),
    ).rejects.toThrow("not owned by caller");
  });
});

describe("recordOptOut", () => {
  it("calls record_consent_event with event=opt_out and an optional source", async () => {
    const rpc = vi.fn(async () => ({
      data: { ...fakeContact, opt_in_status: "no" },
      error: null,
    }));
    const client = fakeClient(rpc);

    const result = await recordOptOut(client, {
      contactId: CONTACT_ID,
      rawMessageId: "wamid.STOP1",
    });

    expect(result.opt_in_status).toBe("no");
    expect(rpc).toHaveBeenCalledWith("record_consent_event", {
      p_contact_id: CONTACT_ID,
      p_event: "opt_out",
      p_source: null,
      p_consent_text: null,
      p_raw_message_id: "wamid.STOP1",
      p_channel: null,
    });
  });

  it("allows omitting source entirely (a raw STOP reply has none)", async () => {
    const rpc = vi.fn(async () => ({
      data: { ...fakeContact, opt_in_status: "no" },
      error: null,
    }));
    const client = fakeClient(rpc);

    await expect(recordOptOut(client, { contactId: CONTACT_ID })).resolves.toBeDefined();
  });
});
