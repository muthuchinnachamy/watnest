import { describe, it, expect } from "vitest";
import { matchQrOptIn, slugifySource, isBareOffersKeyword, buildOptInWaLink } from "./qr-optin";

describe("matchQrOptIn", () => {
  const positiveCases: Array<[string, string]> = [
    ["OFFERS #counter", "counter"],
    ["offers #counter", "counter"],
    ["Offers #Counter", "counter"],
    ["OFFERS#counter", "counter"],
    ["OFFERS # counter", "counter"],
    ["  OFFERS #counter  ", "counter"],
    ["OFFERS #bill", "bill"],
    ["OFFERS #bag", "bag"],
    ["OFFERS #poster", "poster"],
    ["OFFERS #instagram", "instagram"],
    ["OFFERS #diwali-stall", "diwali-stall"],
    ["OFFERS #diwali_stall", "diwali_stall"],
    ["OFFERS #counter2", "counter2"],
  ];

  for (const [text, expectedSource] of positiveCases) {
    it(`matches ${JSON.stringify(text)} -> source "${expectedSource}"`, () => {
      expect(matchQrOptIn(text)).toEqual({ source: expectedSource });
    });
  }

  const negativeCases: string[] = [
    "OFFERS", // bare OFFERS — stays on T3's plain-keyword path
    "offers",
    "OFFERS #", // empty source
    "OFFERS # ", // whitespace-only source
    "OFFERS counter", // missing '#'
    "please send OFFERS #counter", // not a whole-message match
    "OFFERS #counter please", // not a whole-message match
    "STOP",
    "START",
    "hello",
    "",
    "   ",
    "OFFERS #count er", // space inside the source token
  ];

  for (const text of negativeCases) {
    it(`returns null for ${JSON.stringify(text)}`, () => {
      expect(matchQrOptIn(text)).toBeNull();
    });
  }
});

describe("slugifySource", () => {
  it("lowercases and keeps clean alphanumeric labels as-is", () => {
    expect(slugifySource("counter")).toBe("counter");
    expect(slugifySource("Counter")).toBe("counter");
  });

  it("replaces spaces and punctuation with hyphens", () => {
    expect(slugifySource("Diwali Stall")).toBe("diwali-stall");
    expect(slugifySource("Diwali Stall 2026!")).toBe("diwali-stall-2026");
  });

  it("trims leading/trailing hyphens produced by leading/trailing junk", () => {
    expect(slugifySource("  #Diwali Stall#  ")).toBe("diwali-stall");
  });

  it("round-trips through matchQrOptIn", () => {
    const slug = slugifySource("Diwali Stall 2026!");
    const message = `OFFERS #${slug}`;
    expect(matchQrOptIn(message)).toEqual({ source: slug });
  });
});

describe("isBareOffersKeyword", () => {
  for (const text of ["OFFERS", "offers", "Offer", "  OFFERS  ", "offer"]) {
    it(`matches ${JSON.stringify(text)}`, () => {
      expect(isBareOffersKeyword(text)).toBe(true);
    });
  }

  for (const text of ["OFFERS #counter", "OFFERS please", "please OFFERS", "STOP", "", "offerss"]) {
    it(`does not match ${JSON.stringify(text)}`, () => {
      expect(isBareOffersKeyword(text)).toBe(false);
    });
  }
});

describe("buildOptInWaLink", () => {
  it("builds a wa.me link from a Meta-formatted display_phone, digits only", () => {
    expect(buildOptInWaLink("91 99947 77298", "OFFERS #counter")).toBe(
      "https://wa.me/919994777298?text=OFFERS%20%23counter",
    );
  });

  it("strips a leading '+' the same way as internal spaces", () => {
    expect(buildOptInWaLink("+91 99947 77298", "OFFERS #counter")).toBe(
      "https://wa.me/919994777298?text=OFFERS%20%23counter",
    );
  });

  it("returns null when there is no connected number yet", () => {
    expect(buildOptInWaLink(null, "OFFERS #counter")).toBeNull();
    expect(buildOptInWaLink(undefined, "OFFERS #counter")).toBeNull();
    expect(buildOptInWaLink("", "OFFERS #counter")).toBeNull();
  });

  it("returns null for a value with no digits at all", () => {
    expect(buildOptInWaLink("n/a", "OFFERS #counter")).toBeNull();
  });
});
