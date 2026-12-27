import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { __resetRateLimitForTests } from "@/lib/rate-limit";

// Isolated from route.test.ts's large mock suite — this file only
// exercises the invalid-signature diagnostics added for STATUS.md
// open item 1 (entry id extraction + rate-limited app_errors write),
// not the rest of the webhook's processing logic.

vi.mock("@/lib/whatsapp/webhook-signature", () => ({
  verifyMetaWebhookSignature: () => false,
  verifyWebhookVerifyToken: () => null,
}));

interface ReportErrorInput {
  code: string;
  message: string;
  context?: Record<string, unknown>;
}

const reportErrorMock = vi.hoisted(() => vi.fn(async (_input: ReportErrorInput) => {}));
vi.mock("@/lib/errors/report", () => ({ reportError: reportErrorMock }));

vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({}) }));

const { POST } = await import("./route");

function postWithEntryId(entryId: string | null) {
  const body = entryId ? { entry: [{ id: entryId }] } : { entry: [] };
  return POST(
    new Request("http://x/api/whatsapp/webhook", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "x-hub-signature-256": "sha256=deadbeef" },
    }),
  );
}

describe("POST /api/whatsapp/webhook — invalid-signature diagnostics", () => {
  beforeEach(() => {
    __resetRateLimitForTests();
    reportErrorMock.mockClear();
  });
  afterEach(() => {
    __resetRateLimitForTests();
  });

  it("401s and reports entry[0].id with the cross-app hint", async () => {
    const res = await postWithEntryId("waba-123");
    expect(res.status).toBe(401);
    expect(reportErrorMock).toHaveBeenCalledTimes(1);
    const call = reportErrorMock.mock.calls.at(0)?.[0];
    expect(call?.code).toBe("invalid_signature");
    expect(call?.message).toContain("waba-123");
    expect(call?.message).toContain("signed by a different Meta app");
    expect(call?.context).toEqual({ entry_id: "waba-123" });
  });

  it("401s with no entry id when the body has none, without throwing", async () => {
    const res = await postWithEntryId(null);
    expect(res.status).toBe(401);
    expect(reportErrorMock).toHaveBeenCalledTimes(1);
    expect(reportErrorMock.mock.calls.at(0)?.[0].context).toBeUndefined();
  });

  it("rate-limits repeated invalid-signature hits to one app_errors write per window", async () => {
    await postWithEntryId("waba-1");
    const res2 = await postWithEntryId("waba-1");
    const res3 = await postWithEntryId("waba-1");
    expect(res2.status).toBe(401);
    expect(res3.status).toBe(401);
    // Still a 401 every time — only the app_errors write is throttled.
    expect(reportErrorMock).toHaveBeenCalledTimes(1);
  });
});
