import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { verifyMetaWebhookSignature, verifyWebhookVerifyToken } from "./webhook-signature";

const SECRET = process.env.META_APP_SECRET!;

function signedHeader(body: string, secret: string = SECRET): string {
  const hex = crypto.createHmac("sha256", secret).update(body).digest("hex");
  return `sha256=${hex}`;
}

describe("verifyMetaWebhookSignature", () => {
  it("accepts a request signed with the correct secret", () => {
    const body = JSON.stringify({ object: "whatsapp_business_account" });
    expect(verifyMetaWebhookSignature(body, signedHeader(body))).toBe(true);
  });

  it("rejects a signature computed with a different secret", () => {
    const body = "{}";
    expect(verifyMetaWebhookSignature(body, signedHeader(body, "wrong"))).toBe(
      false,
    );
  });

  it("rejects when the body has been tampered with after signing", () => {
    const original = '{"entry":[]}';
    const header = signedHeader(original);
    const tampered = '{"entry":[{"id":"injected"}]}';
    expect(verifyMetaWebhookSignature(tampered, header)).toBe(false);
  });

  it("rejects a missing header", () => {
    expect(verifyMetaWebhookSignature("anything", null)).toBe(false);
  });

  it("rejects a header without the sha256= prefix", () => {
    const body = "{}";
    const hex = crypto
      .createHmac("sha256", SECRET)
      .update(body)
      .digest("hex");
    expect(verifyMetaWebhookSignature(body, hex)).toBe(false);
    expect(verifyMetaWebhookSignature(body, `sha512=${hex}`)).toBe(false);
  });

  it("rejects a header of the wrong length without throwing", () => {
    // timingSafeEqual would throw on length mismatch — the guard inside
    // the verifier should catch this and return false instead.
    expect(verifyMetaWebhookSignature("{}", "sha256=tooshort")).toBe(false);
  });

  describe("fail-closed when secret is missing", () => {
    const originalSecret = process.env.META_APP_SECRET;
    beforeEach(() => {
      delete process.env.META_APP_SECRET;
    });
    afterEach(() => {
      process.env.META_APP_SECRET = originalSecret;
    });

    it("rejects even a correctly-formed signature when no secret is configured", () => {
      const body = "{}";
      // Use the original secret to produce the header so we can verify
      // the rejection is solely due to missing config.
      const header = signedHeader(body, originalSecret!);
      expect(verifyMetaWebhookSignature(body, header)).toBe(false);
    });
  });
});

describe("verifyWebhookVerifyToken", () => {
  const ORIGINAL = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    else process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = ORIGINAL;
  });

  it("returns null (not false) when the env var is unset — caller should fall back", () => {
    delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    expect(verifyWebhookVerifyToken("anything")).toBeNull();
  });

  it("returns true for a matching token", () => {
    process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = "prod-token";
    expect(verifyWebhookVerifyToken("prod-token")).toBe(true);
  });

  it("returns false for a mismatched token, without throwing", () => {
    process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = "prod-token";
    expect(verifyWebhookVerifyToken("wrong-token")).toBe(false);
  });

  it("returns false (not a throw) for a token of a different length", () => {
    process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = "prod-token";
    expect(verifyWebhookVerifyToken("short")).toBe(false);
  });
});
