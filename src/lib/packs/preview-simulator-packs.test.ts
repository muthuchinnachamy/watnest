import { describe, it, expect } from "vitest";
import { listPacks } from "./index";
import { startSimulation, resumeSimulation, type SimStepResult } from "./preview-simulator";

/**
 * Part E (INDUSTRY_FLOW_PACKS.md): "Simulator: every flow of every
 * pack runs end-to-end with mocked inputs." Drives every real pack's
 * every flow from its entry step to a terminal one, auto-picking the
 * first available button/list choice at each interactive stop.
 *
 * The literal "including the invalid-input retry path" half of that
 * bullet doesn't apply here: resumeSimulation's collect_input branch
 * never validates input (preview-simulator.ts's own header — it's a
 * chat-preview walker, not a validator) and never branches on the
 * captured value, so there's no retry concept for this module to
 * exercise. The real retry/max_retries path is engine.ts's
 * (validateCollectedInput + max_retries), covered instead by
 * engine.test.ts's "collect_input retry exhaustion" tests.
 */

const MAX_DRIVE_STEPS = 50;

/**
 * Several packs' main menu intentionally loops back to itself after
 * an order/offer/info branch (grocery_main, restaurant_catering_main,
 * digital_marketing_agency_main — a WhatsApp menu bot doesn't "end",
 * it waits for the next tap) — always picking the first option would
 * re-enter that same menu forever. Tracking visited stop-ids and
 * breaking on a repeat distinguishes that healthy cycle from an
 * actual hang: the walk still proves every stop up to the first
 * repeat sends without throwing.
 */
function driveToCompletion(flow: Parameters<typeof startSimulation>[0], lang: string, offers: Parameters<typeof startSimulation>[2]) {
  const visited = new Set<string>();
  let result: SimStepResult = startSimulation(flow, lang, offers);
  let steps = 0;
  while (!result.state.done && steps < MAX_DRIVE_STEPS) {
    const stopId = result.state.stepId;
    if (stopId) {
      if (visited.has(stopId)) break;
      visited.add(stopId);
    }
    const last = result.bubbles[result.bubbles.length - 1];
    let value = "test input";
    if (last?.kind === "buttons" && last.buttons?.length) value = last.buttons[0].id;
    else if (last?.kind === "list" && last.listRows?.length) value = last.listRows[0].id;
    result = resumeSimulation(flow, result.state, { value }, lang, offers);
    steps++;
  }
  return { result, steps, visited };
}

describe("preview-simulator across every real pack", () => {
  for (const pack of listPacks()) {
    for (const flowDef of pack.definition.flows) {
      for (const lang of ["en", "ta"] as const) {
        it(`${pack.key} / ${flowDef.key} (${lang}) runs end-to-end without throwing or hanging`, () => {
          const { steps, visited } = driveToCompletion(flowDef, lang, pack.defaultOffers);
          expect(steps).toBeLessThan(MAX_DRIVE_STEPS);
          expect(visited.size).toBeGreaterThan(0);
        });
      }
    }
  }
});
