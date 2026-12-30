import { describe, it, expect } from "vitest";
import { startSimulation, resumeSimulation } from "./preview-simulator";
import type { PackFlow } from "@/lib/flows/pack-schema";
import type { PackOfferSpec } from "./types";

function flow(steps: PackFlow["steps"]): PackFlow {
  return {
    key: "t",
    name: "Test flow",
    trigger: { type: "first_message" },
    steps,
    active_default: true,
  };
}

describe("preview-simulator", () => {
  it("walks auto-advancing steps until an interactive one, resolving i18n text", () => {
    const f = flow([
      { id: "s1", type: "send_text", text: { en: "Hi", ta: "வணக்கம்" }, next: "s2" },
      { id: "s2", type: "buttons", text: "Pick one", options: [{ id: "a", title: "A", next: "s3" }] },
      { id: "s3", type: "end", text: "Bye" },
    ]);
    const r = startSimulation(f, "ta");
    expect(r.bubbles).toHaveLength(2);
    expect(r.bubbles[0]).toMatchObject({ kind: "text", text: "வணக்கம்" });
    expect(r.bubbles[1]).toMatchObject({ kind: "buttons", text: "Pick one" });
    expect(r.state.done).toBe(false);
    expect(r.state.stepId).toBe("s2");
  });

  it("falls back to english when a language is missing from the i18n map", () => {
    const f = flow([{ id: "s1", type: "send_text", text: { en: "Hello" }, next: "s2" }, { id: "s2", type: "end" }]);
    const r = startSimulation(f, "ta");
    expect(r.bubbles[0].text).toBe("Hello");
  });

  it("resumes a buttons step on the matching option and stops on a non-match", () => {
    const f = flow([
      { id: "s1", type: "buttons", text: "Pick", options: [{ id: "yes", title: "Yes", next: "s2" }] },
      { id: "s2", type: "end", text: "Done" },
    ]);
    const start = startSimulation(f, "en");
    const resumed = resumeSimulation(f, start.state, { value: "yes" }, "en");
    expect(resumed.bubbles[0]).toMatchObject({ kind: "text", text: "Done" });
    expect(resumed.state.done).toBe(true);

    const stuck = resumeSimulation(f, start.state, { value: "nope" }, "en");
    expect(stuck.bubbles).toHaveLength(0);
    expect(stuck.state.done).toBe(true);
  });

  it("resumes a list step on the matching row id", () => {
    const f = flow([
      { id: "s1", type: "list", text: "Pick", button_label: "Open", rows: [{ id: "r1", title: "Row 1", next: "s2" }] },
      { id: "s2", type: "end" },
    ]);
    const start = startSimulation(f, "en");
    const resumed = resumeSimulation(f, start.state, { value: "r1" }, "en");
    expect(resumed.state.done).toBe(true);
  });

  it("collects a typed value into vars and continues", () => {
    const f = flow([
      {
        id: "s1",
        type: "collect_input",
        field: "name",
        prompt: "Your name?",
        validation: "text",
        max_retries: 2,
        next: "s2",
      },
      { id: "s2", type: "send_text", text: "Thanks", next: "s3" },
      { id: "s3", type: "end" },
    ]);
    const start = startSimulation(f, "en");
    expect(start.state.awaitingField).toBe("name");
    const resumed = resumeSimulation(f, start.state, { value: "Priya" }, "en");
    expect(resumed.state.vars.name).toBe("Priya");
    expect(resumed.bubbles[0]).toMatchObject({ text: "Thanks" });
  });

  it("surfaces choice validation's choices list for the UI to render as chips", () => {
    const f = flow([
      {
        id: "s1",
        type: "collect_input",
        field: "size",
        prompt: "Size?",
        validation: "choice",
        choices: ["S", "M", "L"],
        max_retries: 2,
        next: "s2",
      },
      { id: "s2", type: "end" },
    ]);
    const r = startSimulation(f, "en");
    expect(r.bubbles[0].choices).toEqual(["S", "M", "L"]);
  });

  it("resolves send_offer against the pack's offer metadata when present, else shows the bare key", () => {
    const f = flow([{ id: "s1", type: "send_offer", offer_key: "welcome10" }]);
    const offers: PackOfferSpec[] = [
      { key: "welcome10", title: "10% off", discountText: "First order", expiryDays: 7 },
    ];
    const withOffer = startSimulation(f, "en", offers);
    expect(withOffer.bubbles[0].text).toContain("10% off");
    expect(withOffer.state.done).toBe(true);

    const withoutOffer = startSimulation(f, "en", []);
    expect(withoutOffer.bubbles[0].text).toBe("🎁 Offer: welcome10");
  });

  it("stops after show_catalog when it has no next", () => {
    const f = flow([{ id: "s1", type: "show_catalog", category: "Sarees" }]);
    const r = startSimulation(f, "en");
    expect(r.bubbles[0]).toMatchObject({ kind: "catalog", text: "Catalog: Sarees" });
    expect(r.state.done).toBe(true);
  });

  it("follows goto without emitting a bubble", () => {
    const f = flow([
      { id: "s1", type: "goto", step_id: "s3" },
      { id: "s2", type: "end", text: "skipped" },
      { id: "s3", type: "end", text: "landed" },
    ]);
    const r = startSimulation(f, "en");
    expect(r.bubbles).toHaveLength(1);
    expect(r.bubbles[0].text).toBe("landed");
  });

  it("treats notify_owner as an owner-facing bubble, not customer-facing", () => {
    const f = flow([{ id: "s1", type: "notify_owner", text: "New lead!", next: "s2" }, { id: "s2", type: "end" }]);
    const r = startSimulation(f, "en");
    expect(r.bubbles[0].from).toBe("owner");
  });

  it("terminates a pathological goto loop instead of hanging", () => {
    const f = flow([
      { id: "s1", type: "goto", step_id: "s2" },
      { id: "s2", type: "goto", step_id: "s1" },
    ]);
    const r = startSimulation(f, "en");
    expect(r.state.done).toBe(true);
  });

  it("does nothing on resume once the simulation is already done", () => {
    const f = flow([{ id: "s1", type: "end", text: "bye" }]);
    const start = startSimulation(f, "en");
    const resumed = resumeSimulation(f, start.state, { value: "anything" }, "en");
    expect(resumed.bubbles).toHaveLength(0);
    expect(resumed.state).toBe(start.state);
  });
});
