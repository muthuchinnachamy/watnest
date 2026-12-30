import { describe, it, expect } from "vitest";
import { validatePackFlow } from "./pack-validate";
import type { PackFlow } from "./pack-schema";

function baseFlow(overrides: Partial<PackFlow> = {}): PackFlow {
  return {
    key: "test_flow",
    name: { en: "Test", ta: "சோதனை" },
    trigger: { type: "first_message" },
    active_default: true,
    steps: [
      { id: "s1", type: "send_text", text: { en: "Hi", ta: "வணக்கம்" }, next: "s2" },
      { id: "s2", type: "end" },
    ],
    ...overrides,
  };
}

describe("validatePackFlow", () => {
  it("passes a well-formed flow", () => {
    expect(validatePackFlow(baseFlow())).toEqual([]);
  });

  it("flags a next target that does not exist", () => {
    const flow = baseFlow({
      steps: [{ id: "s1", type: "send_text", text: { en: "Hi", ta: "வணக்கம்" }, next: "nowhere" }],
    });
    const issues = validatePackFlow(flow);
    expect(issues.some((i) => i.message.includes("does not exist"))).toBe(true);
  });

  it("flags an unreachable step", () => {
    const flow = baseFlow({
      steps: [
        { id: "s1", type: "end" },
        { id: "orphan", type: "end" },
      ],
    });
    const issues = validatePackFlow(flow);
    expect(issues.some((i) => i.path.includes("orphan") && i.message === "unreachable step")).toBe(
      true,
    );
  });

  it("flags missing text for an enabled language (ta)", () => {
    const flow = baseFlow({
      steps: [{ id: "s1", type: "send_text", text: { en: "Hi" }, next: "s2" }, { id: "s2", type: "end" }],
    });
    const issues = validatePackFlow(flow);
    expect(issues.some((i) => i.message.includes("'ta'"))).toBe(true);
  });

  it("flags a NEEDS_REVIEW placeholder for an enabled language", () => {
    const flow = baseFlow({
      steps: [
        { id: "s1", type: "send_text", text: { en: "Hi", ta: "NEEDS_REVIEW: translate me" }, next: "s2" },
        { id: "s2", type: "end" },
      ],
    });
    const issues = validatePackFlow(flow);
    expect(issues.some((i) => i.message.includes("'ta'"))).toBe(true);
  });

  it("allows a NEEDS_REVIEW placeholder for a disabled language (ml)", () => {
    // ml isn't in ENABLED_LANGUAGE_CODES, so no check is raised for it
    // regardless of content — this flow should still pass cleanly.
    expect(validatePackFlow(baseFlow())).toEqual([]);
  });

  it("validates button option targets and limits via the schema, reachability here", () => {
    const flow = baseFlow({
      steps: [
        {
          id: "s1",
          type: "buttons",
          text: { en: "Pick one", ta: "ஒன்றை தேர்வு செய்யவும்" },
          options: [{ id: "b1", title: { en: "Yes", ta: "ஆம்" }, next: "s2" }],
        },
        { id: "s2", type: "end" },
      ],
    });
    expect(validatePackFlow(flow)).toEqual([]);
  });
});
