import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { listPacks, PACKS } from "./index";
import { validatePackFlow } from "@/lib/flows/pack-validate";
import { packDefinitionSchema } from "@/lib/flows/pack-schema";
import { ENABLED_LANGUAGE_CODES } from "@/lib/i18n/languages";

const ASSETS_ROOT = join(process.cwd(), "assets", "templates");

function expectI18nCoverage(text: unknown, label: string) {
  if (typeof text === "string") return;
  for (const code of ENABLED_LANGUAGE_CODES) {
    const v = (text as Record<string, string>)[code];
    expect(v, `${label} missing '${code}' text`).toBeTruthy();
  }
}

describe("industry pack registry", () => {
  it("registers exactly the 5 packs from INDUSTRY_FLOW_PACKS.md Part C", () => {
    expect(Object.keys(PACKS).sort()).toEqual(
      ["digital_marketing_agency", "dress_shop", "grocery", "real_estate", "restaurant_catering"].sort(),
    );
    expect(listPacks()).toHaveLength(5);
  });

  for (const pack of listPacks()) {
    describe(`pack: ${pack.key}`, () => {
      it("key matches its definition's key", () => {
        expect(pack.definition.key).toBe(pack.key);
      });

      it("parses as a valid PackDefinition (zod shape)", () => {
        expect(() => packDefinitionSchema.parse(pack.definition)).not.toThrow();
      });

      it("every flow has no structural/reachability/language issues", () => {
        for (const flow of pack.definition.flows) {
          const issues = validatePackFlow(flow);
          expect(issues, JSON.stringify(issues)).toEqual([]);
        }
      });

      it("every flow's step ids are unique within that flow", () => {
        for (const flow of pack.definition.flows) {
          const ids = flow.steps.map((s) => s.id);
          expect(new Set(ids).size, `${flow.key} has duplicate step ids`).toBe(ids.length);
        }
      });

      it("has at least 4 templates, each with en+ta body text", () => {
        expect(pack.templates.length).toBeGreaterThanOrEqual(4);
        for (const t of pack.templates) {
          expect(t.body.en, `${pack.key}.${t.key} missing en body`).toBeTruthy();
          expect(t.body.ta, `${pack.key}.${t.key} missing ta body`).toBeTruthy();
          expect(["MARKETING", "UTILITY"]).toContain(t.category);
          if (t.header === "image" || t.header === "document") {
            expect(t.assetFile, `${pack.key}.${t.key} has a ${t.header} header but no assetFile`).toBeTruthy();
          }
        }
      });

      it("every quick reply has en+ta coverage", () => {
        expect(pack.quickReplies.length).toBeGreaterThan(0);
        for (const [i, qr] of pack.quickReplies.entries()) {
          expectI18nCoverage(qr, `${pack.key}.quickReplies[${i}]`);
        }
      });

      it("every default offer has en+ta coverage", () => {
        for (const offer of pack.defaultOffers) {
          expectI18nCoverage(offer.title, `${pack.key}.offers.${offer.key}.title`);
          expectI18nCoverage(offer.discountText, `${pack.key}.offers.${offer.key}.discountText`);
          expect(offer.expiryDays).toBeGreaterThan(0);
        }
      });

      it("has lead stages only if, and whenever, it is a lead business", () => {
        if (pack.isLeadBusiness) {
          expect(pack.leadStages?.length ?? 0).toBeGreaterThan(0);
        } else {
          expect(pack.leadStages ?? []).toEqual([]);
        }
      });

      it("has at least one seasonal broadcast idea, each with a valid month", () => {
        expect(pack.seasonalIdeas.length).toBeGreaterThan(0);
        for (const idea of pack.seasonalIdeas) {
          expect(idea.month).toBeGreaterThanOrEqual(1);
          expect(idea.month).toBeLessThanOrEqual(12);
          expect(idea.occasion).toBeTruthy();
          expect(idea.suggestedTemplateKey).toBeTruthy();
        }
      });

      it("every declared asset placeholder file actually exists on disk", () => {
        expect(pack.assetPlaceholders.length).toBeGreaterThan(0);
        for (const file of pack.assetPlaceholders) {
          const full = join(ASSETS_ROOT, pack.key, file);
          expect(existsSync(full), `missing placeholder asset: ${full}`).toBe(true);
        }
      });

      it("every template's assetFile is a declared asset placeholder", () => {
        for (const t of pack.templates) {
          if (t.assetFile) {
            expect(pack.assetPlaceholders).toContain(t.assetFile);
          }
        }
      });
    });
  }
});
