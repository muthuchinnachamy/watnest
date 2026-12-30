import { describe, it, expect } from "vitest";
import {
  resolveI18nText,
  isEnabledLanguage,
  ENABLED_LANGUAGE_CODES,
} from "./languages";

describe("isEnabledLanguage", () => {
  it("en and ta are enabled, ml is not", () => {
    expect(isEnabledLanguage("en")).toBe(true);
    expect(isEnabledLanguage("ta")).toBe(true);
    expect(isEnabledLanguage("ml")).toBe(false);
  });

  it("matches the exported list", () => {
    expect(ENABLED_LANGUAGE_CODES).toEqual(["en", "ta"]);
  });
});

describe("resolveI18nText", () => {
  it("passes a plain string through untouched", () => {
    expect(resolveI18nText("hello", "ta")).toBe("hello");
  });

  it("picks the preferred language when present", () => {
    expect(resolveI18nText({ en: "Hi", ta: "Vanakkam" }, "ta")).toBe(
      "Vanakkam",
    );
  });

  it("falls back to a business language when preferred is missing", () => {
    expect(
      resolveI18nText({ en: "Hi" }, "ta", ["ta", "en"]),
    ).toBe("Hi");
  });

  it("falls back to the default language code", () => {
    expect(resolveI18nText({ en: "Hi", ta: "Vanakkam" }, null)).toBe("Hi");
  });

  it("falls back to any key rather than returning empty", () => {
    expect(resolveI18nText({ ta: "Vanakkam" }, "fr", ["fr"])).toBe(
      "Vanakkam",
    );
  });

  it("never throws on an empty map", () => {
    expect(resolveI18nText({}, "en")).toBe("");
  });
});
