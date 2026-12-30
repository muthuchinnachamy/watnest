import { describe, it, expect, vi, beforeEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getPack } from "./index";

const createCustomTemplateMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/whatsapp/custom-template", async () => {
  const actual = await vi.importActual<typeof import("@/lib/whatsapp/custom-template")>(
    "@/lib/whatsapp/custom-template",
  );
  return { ...actual, createCustomTemplate: createCustomTemplateMock };
});

import { submitPackTemplates } from "./submit-templates";

function fakeDb(): SupabaseClient {
  return {
    from: () => ({
      insert: () => ({
        select: () => ({
          single: async () => ({ data: { id: "row-1" }, error: null }),
        }),
      }),
    }),
  } as unknown as SupabaseClient;
}

describe("submitPackTemplates", () => {
  beforeEach(() => {
    createCustomTemplateMock.mockReset();
  });

  it("submits one call per template × language and records each local row", async () => {
    createCustomTemplateMock.mockResolvedValue({ success: true, id: "meta-1", status: "PENDING" });
    const pack = getPack("dress_shop")!;
    const results = await submitPackTemplates({
      db: fakeDb(),
      userId: "u1",
      businessId: "b1",
      wabaId: "waba1",
      accessToken: "tok",
      appId: "app1",
      pack,
      templateKeys: [pack.templates[0].key],
      readAsset: () => Buffer.from("fake-bytes"),
    });
    const expectedLangs = Object.keys(pack.templates[0].body).length;
    expect(results).toHaveLength(expectedLangs);
    expect(results.every((r) => r.success)).toBe(true);
    expect(createCustomTemplateMock).toHaveBeenCalledTimes(expectedLangs);
  });

  it("reports a per-language failure without stopping the rest", async () => {
    createCustomTemplateMock
      .mockResolvedValueOnce({ success: false, error: "rejected", field: "bodyText" })
      .mockResolvedValue({ success: true, id: "meta-2", status: "PENDING" });
    const pack = getPack("dress_shop")!;
    const results = await submitPackTemplates({
      db: fakeDb(),
      userId: "u1",
      businessId: "b1",
      wabaId: "waba1",
      accessToken: "tok",
      appId: "app1",
      pack,
      templateKeys: [pack.templates[0].key],
      readAsset: () => Buffer.from("fake-bytes"),
    });
    expect(results[0].success).toBe(false);
    expect(results[0].error).toBe("rejected");
  });

  it("fails that template's submission when its header asset can't be read, without touching others", async () => {
    createCustomTemplateMock.mockResolvedValue({ success: true, id: "meta-3", status: "PENDING" });
    const pack = getPack("dress_shop")!;
    const withHeader = pack.templates.find((t) => t.header !== "none")!;
    const results = await submitPackTemplates({
      db: fakeDb(),
      userId: "u1",
      businessId: "b1",
      wabaId: "waba1",
      accessToken: "tok",
      appId: "app1",
      pack,
      templateKeys: [withHeader.key],
      readAsset: () => {
        throw new Error("disk read failed");
      },
    });
    expect(results.every((r) => !r.success)).toBe(true);
    expect(results[0].error).toContain("disk read failed");
    expect(createCustomTemplateMock).not.toHaveBeenCalled();
  });

  it("defaults to every template in the pack when templateKeys is omitted", async () => {
    createCustomTemplateMock.mockResolvedValue({ success: true, id: "meta-4", status: "PENDING" });
    const pack = getPack("dress_shop")!;
    const results = await submitPackTemplates({
      db: fakeDb(),
      userId: "u1",
      businessId: "b1",
      wabaId: "waba1",
      accessToken: "tok",
      appId: "app1",
      pack,
      readAsset: () => Buffer.from("fake-bytes"),
    });
    const expectedCalls = pack.templates.reduce((n, t) => n + Object.keys(t.body).length, 0);
    expect(results).toHaveLength(expectedCalls);
  });
});
