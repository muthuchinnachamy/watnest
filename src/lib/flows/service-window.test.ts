import { describe, it, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isWithinServiceWindow, isConversationWithinServiceWindow } from "./service-window";

describe("isWithinServiceWindow", () => {
  const now = new Date("2026-01-02T00:00:00Z");

  it("is false when there is no last customer message", () => {
    expect(isWithinServiceWindow(null, now)).toBe(false);
    expect(isWithinServiceWindow(undefined, now)).toBe(false);
  });

  it("is true just under 24h ago", () => {
    const at = new Date(now.getTime() - 23 * 60 * 60 * 1000).toISOString();
    expect(isWithinServiceWindow(at, now)).toBe(true);
  });

  it("is false at exactly 24h ago", () => {
    const at = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    expect(isWithinServiceWindow(at, now)).toBe(false);
  });

  it("is false just over 24h ago", () => {
    const at = new Date(now.getTime() - 25 * 60 * 60 * 1000).toISOString();
    expect(isWithinServiceWindow(at, now)).toBe(false);
  });
});

describe("isConversationWithinServiceWindow", () => {
  function fakeDb(data: { last_customer_message_at: string | null } | null, error: { message: string } | null = null) {
    return {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data, error }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;
  }

  it("defaults to false (outside the window) on a lookup error", async () => {
    const db = fakeDb(null, { message: "boom" });
    expect(await isConversationWithinServiceWindow(db, "conv-1")).toBe(false);
  });

  it("defaults to false when the conversation row is missing", async () => {
    const db = fakeDb(null);
    expect(await isConversationWithinServiceWindow(db, "conv-1")).toBe(false);
  });

  it("evaluates the window against the looked-up timestamp", async () => {
    const now = new Date("2026-01-02T00:00:00Z");
    const recent = new Date(now.getTime() - 60 * 1000).toISOString();
    const db = fakeDb({ last_customer_message_at: recent });
    expect(await isConversationWithinServiceWindow(db, "conv-1", now)).toBe(true);
  });
});
