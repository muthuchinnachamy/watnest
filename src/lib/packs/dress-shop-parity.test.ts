import { describe, it, expect } from "vitest";
import { getPack } from "./index";
import type { PackStep } from "@/lib/flows/pack-schema";

/**
 * Part E (INDUSTRY_FLOW_PACKS.md): "Parity: the core pack reproduces
 * the old greeting/menu/catalog/offer/qr behaviour." `dress_shop` is
 * the pack that stands in for "core" (Watnest's original single-
 * tenant pilot business, per CLAUDE.md's Product section).
 *
 * Structural, not behavioral — confirms the flow graph still has a
 * greeting, a menu, and menu branches reaching catalog/offer/store-
 * info/staff-handoff, the same shape the old hand-built demo flow
 * had. Full nested category→product→action catalog browsing is a
 * documented non-goal (node-handlers-catalog.ts's own header: "
 * deliberately NOT full parity with the existing demo catalog
 * module"), so this doesn't attempt that. QR-tag opt-in isn't part
 * of this check either — it's the pre-existing qr-optin webhook
 * system (consent_settings.qr_tag), shared infrastructure untouched
 * by which pack a business runs, not something a pack's own flow
 * graph reproduces.
 */
function stepsById(stepsList: PackStep[]): Map<string, PackStep> {
  return new Map(stepsList.map((s) => [s.id, s]));
}

describe("dress_shop parity with the old greeting/menu/catalog/offer behaviour", () => {
  const pack = getPack("dress_shop")!;
  const flow = pack.definition.flows.find((f) => f.key === "dress_shop_main")!;
  const steps = stepsById(flow.steps);

  it("exists and triggers on the contact's first message, same as the old demo greeting", () => {
    expect(pack).toBeDefined();
    expect(flow.trigger.type).toBe("first_message");
  });

  it("greets, then shows a menu", () => {
    const first = flow.steps[0];
    expect(first.type).toBe("send_text");
    expect("next" in first && first.next).toBeTruthy();
    const menu = steps.get((first as { next: string }).next);
    expect(menu?.type === "list" || menu?.type === "buttons").toBe(true);
  });

  it("the menu has a branch that reaches the catalog", () => {
    const menu = [...steps.values()].find((s) => s.type === "list" || s.type === "buttons");
    expect(menu).toBeDefined();
    const targets = targetsOf(menu!).map((id) => steps.get(id)?.type);
    expect(targets).toContain("show_catalog");
  });

  it("the menu has a branch that reaches an offer", () => {
    const menu = [...steps.values()].find((s) => s.type === "list" || s.type === "buttons");
    const targets = targetsOf(menu!).map((id) => steps.get(id)?.type);
    expect(targets).toContain("send_offer");
  });

  it("the menu has a branch for store info and one for staff handoff", () => {
    const menu = [...steps.values()].find((s) => s.type === "list" || s.type === "buttons");
    const targetTypes = targetsOf(menu!).map((id) => steps.get(id)?.type);
    expect(targetTypes).toContain("send_text"); // store location & timings
    expect(targetTypes.some((t) => t === "handover_to_staff" || t === "notify_owner")).toBe(true);
  });
});

function targetsOf(step: PackStep): string[] {
  if (step.type === "list") return step.rows.map((r) => r.next).filter((n): n is string => Boolean(n));
  if (step.type === "buttons") return step.options.map((o) => o.next).filter((n): n is string => Boolean(n));
  return [];
}
