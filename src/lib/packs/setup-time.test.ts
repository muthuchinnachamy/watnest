import { describe, it, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { computeSetupTime } from "./setup-time";

function fakeDb(auditRow: Record<string, unknown> | null, broadcastRow: Record<string, unknown> | null): SupabaseClient {
  return {
    from: (table: string) => {
      const row = table === "audit_log" ? auditRow : broadcastRow;
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({ order: () => ({ limit: () => ({ maybeSingle: async () => ({ data: row }) }) }) }),
          }),
        }),
      };
    },
  } as unknown as SupabaseClient;
}

describe("computeSetupTime", () => {
  it("returns null setupHours when the pack was never applied", async () => {
    const result = await computeSetupTime(fakeDb(null, { created_at: "2026-01-02T00:00:00Z" }), "biz-1");
    expect(result).toEqual({ packAppliedAt: null, firstBroadcastAt: "2026-01-02T00:00:00Z", setupHours: null });
  });

  it("returns null setupHours when no broadcast has been sent yet", async () => {
    const result = await computeSetupTime(fakeDb({ created_at: "2026-01-01T00:00:00Z" }, null), "biz-1");
    expect(result).toEqual({ packAppliedAt: "2026-01-01T00:00:00Z", firstBroadcastAt: null, setupHours: null });
  });

  it("computes hours between apply and first sent broadcast", async () => {
    const result = await computeSetupTime(
      fakeDb({ created_at: "2026-01-01T00:00:00Z" }, { created_at: "2026-01-02T12:00:00Z" }),
      "biz-1",
    );
    expect(result.setupHours).toBe(36);
  });

  it("treats a broadcast sent before the pack was applied as not counting", async () => {
    const result = await computeSetupTime(
      fakeDb({ created_at: "2026-01-02T00:00:00Z" }, { created_at: "2026-01-01T00:00:00Z" }),
      "biz-1",
    );
    expect(result.setupHours).toBeNull();
  });
});
