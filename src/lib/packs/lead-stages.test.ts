import { describe, it, expect } from "vitest";
import { isTerminalLeadStage, TERMINAL_LEAD_STAGES } from "./lead-stages";

describe("isTerminalLeadStage", () => {
  it("treats Won, Lost and Completed as terminal", () => {
    expect(isTerminalLeadStage("Won")).toBe(true);
    expect(isTerminalLeadStage("Lost")).toBe(true);
    expect(isTerminalLeadStage("Completed")).toBe(true);
  });

  it("treats every other stage as non-terminal", () => {
    expect(isTerminalLeadStage("New")).toBe(false);
    expect(isTerminalLeadStage("Visit booked")).toBe(false);
    expect(isTerminalLeadStage("")).toBe(false);
  });

  it("is case-sensitive, matching the exact pack-authored strings", () => {
    expect(isTerminalLeadStage("won")).toBe(false);
    expect(TERMINAL_LEAD_STAGES.has("WON")).toBe(false);
  });
});
