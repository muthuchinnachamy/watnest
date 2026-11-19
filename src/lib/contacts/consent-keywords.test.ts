import { describe, it, expect } from "vitest";
import {
  classifyConsentKeyword,
  DEFAULT_CONSENT_KEYWORDS,
  type ConsentKeywordConfig,
} from "./consent-keywords";

describe("classifyConsentKeyword — opt-out keywords", () => {
  const cases: string[] = [
    "stop",
    "STOP",
    "Stop",
    "Stop.",
    "STOP!",
    "  stop  ",
    "stop🛑",
    "stop all",
    "STOP ALL",
    "unsubscribe",
    "Unsubscribe!",
    "cancel",
    "Cancel",
    "end",
    "quit",
    "no more",
    "No More",
    "நிறுத்து",
    "நிறுத்து!",
    "நிறுத்தவும்",
    "வேண்டாம்",
    "stop pannu",
    "Stop Pannu",
    "venam",
    "VENAM",
  ];

  for (const text of cases) {
    it(`classifies ${JSON.stringify(text)} as opt_out`, () => {
      expect(classifyConsentKeyword(text)).toBe("opt_out");
    });
  }
});

describe("classifyConsentKeyword — opt-in keywords", () => {
  const cases: string[] = [
    "start",
    "START",
    "Start",
    "Start.",
    "yes",
    "Yes",
    "YES!",
    "offers",
    "Offers",
    "offer",
    "subscribe",
    "Subscribe",
    "ஆம்",
    "ஆம்.",
    "சரி",
    "சரி.",
    "வேண்டும்",
    "start 🙂",
  ];

  for (const text of cases) {
    it(`classifies ${JSON.stringify(text)} as opt_in`, () => {
      expect(classifyConsentKeyword(text)).toBe("opt_in");
    });
  }
});

describe("classifyConsentKeyword — false positives (whole-message match only)", () => {
  const cases: string[] = [
    "don't stop sending",
    "please don't stop",
    "no more please",
    "I want to cancel my order tomorrow",
    "yes please send more offers",
    "stopwatch",
    "unsubscribe me please",
    "start the car",
    "hello",
    "",
    "   ",
    "நான் நிறுத்த மாட்டேன்", // "I will not stop" — contains root but not the exact keyword
  ];

  for (const text of cases) {
    it(`returns null for ${JSON.stringify(text)}`, () => {
      expect(classifyConsentKeyword(text)).toBeNull();
    });
  }
});

describe("classifyConsentKeyword — custom per-account config", () => {
  it("matches a custom keyword not present in the defaults", () => {
    const config: ConsentKeywordConfig = {
      optOut: ["remove me"],
      optIn: ["add me"],
    };
    expect(classifyConsentKeyword("remove me", config)).toBe("opt_out");
    expect(classifyConsentKeyword("add me", config)).toBe("opt_in");
  });

  it("no longer matches a default keyword once overridden", () => {
    const config: ConsentKeywordConfig = {
      optOut: ["remove me"],
      optIn: ["add me"],
    };
    expect(classifyConsentKeyword("stop", config)).toBeNull();
  });

  it("falls back to platform defaults when a list is empty", () => {
    const config: ConsentKeywordConfig = { optOut: [], optIn: ["add me"] };
    expect(classifyConsentKeyword("stop", config)).toBe("opt_out");
  });

  it("DEFAULT_CONSENT_KEYWORDS is used when no config is passed", () => {
    expect(classifyConsentKeyword("stop")).toBe(
      classifyConsentKeyword("stop", DEFAULT_CONSENT_KEYWORDS),
    );
  });
});
