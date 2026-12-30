import { describe, it, expect } from "vitest";
import { editableFieldsForStep, applyEditedTextsToFlow } from "./editable-fields";
import type { PackFlow, PackStep } from "@/lib/flows/pack-schema";

function flow(steps: PackFlow["steps"]): PackFlow {
  return { key: "t", name: "Test", trigger: { type: "first_message" }, steps, active_default: true };
}

describe("editableFieldsForStep", () => {
  it("exposes send_text's text field", () => {
    const step: PackStep = { id: "s1", type: "send_text", text: "Hi", next: "s2" };
    expect(editableFieldsForStep(step)).toEqual([{ configKey: "text", label: "Message", value: "Hi" }]);
  });

  it("exposes list's text and button_label, not row titles", () => {
    const step: PackStep = {
      id: "s1",
      type: "list",
      text: "Pick",
      button_label: "Open",
      rows: [{ id: "r1", title: "Row", next: "s2" }],
    };
    const fields = editableFieldsForStep(step);
    expect(fields.map((f) => f.configKey)).toEqual(["text", "button_label"]);
  });

  it("maps collect_input's prompt field to the compiled prompt_text key", () => {
    const step: PackStep = {
      id: "s1",
      type: "collect_input",
      field: "name",
      prompt: "Your name?",
      validation: "text",
      max_retries: 2,
      next: "s2",
    };
    expect(editableFieldsForStep(step)).toEqual([{ configKey: "prompt_text", label: "Prompt", value: "Your name?" }]);
  });

  it("returns nothing editable for structural-only steps", () => {
    const step: PackStep = { id: "s1", type: "wait", minutes: 5, next: "s2" };
    expect(editableFieldsForStep(step)).toEqual([]);
  });

  it("omits end's text field when the step has none", () => {
    const step: PackStep = { id: "s1", type: "end" };
    expect(editableFieldsForStep(step)).toEqual([]);
  });
});

describe("applyEditedTextsToFlow", () => {
  it("overlays an override onto the matching step field for preview", () => {
    const f = flow([{ id: "s1", type: "send_text", text: "Hi", next: "s2" }, { id: "s2", type: "end" }]);
    const overlaid = applyEditedTextsToFlow(f, { "s1.text": "Hello there!" });
    expect(overlaid.steps[0]).toMatchObject({ text: "Hello there!" });
  });

  it("leaves steps without a matching override untouched", () => {
    const f = flow([{ id: "s1", type: "send_text", text: "Hi", next: "s2" }, { id: "s2", type: "end" }]);
    const overlaid = applyEditedTextsToFlow(f, { "other.text": "x" });
    expect(overlaid.steps[0]).toMatchObject({ text: "Hi" });
  });

  it("overlays collect_input's prompt via the compiled prompt_text key", () => {
    const f = flow([
      { id: "s1", type: "collect_input", field: "name", prompt: "Name?", validation: "text", max_retries: 2, next: "s2" },
      { id: "s2", type: "end" },
    ]);
    const overlaid = applyEditedTextsToFlow(f, { "s1.prompt_text": "What's your name?" });
    expect(overlaid.steps[0]).toMatchObject({ prompt: "What's your name?" });
  });
});
