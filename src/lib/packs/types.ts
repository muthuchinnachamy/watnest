/**
 * The richer "industry pack" wrapper around a pack-authored flow
 * (`pack-schema.ts`'s `PackDefinition`) — INDUSTRY_FLOW_PACKS.md Part
 * C. `PackDefinition` only models the flow graph itself (what
 * apply-pack.ts writes into `flows`/`flow_nodes`); a pack also needs
 * the non-flow business metadata Part C asks for (templates, default
 * offers, quick replies, catalog categories, lead stages, seasonal
 * broadcast ideas, asset placeholders). None of that metadata is
 * consumed by the engine — Part D's apply/preview UI is what reads
 * it, to provision `offers`/`quick_replies`/catalog rows and to
 * bulk-submit the templates to Meta. Declaring it here now, ahead of
 * that UI, means Part D only has to read this shape, not invent it.
 */

import type { PackDefinition } from "@/lib/flows/pack-schema";

export type I18nText = string | Record<string, string>;

export interface PackTemplateSpec {
  /** Becomes the Meta template name as `${pack.key}_${key}`. */
  key: string;
  category: "MARKETING" | "UTILITY";
  header: "none" | "image" | "document";
  /** One WhatsApp template body per language code (en/ta), with `{{1}}`-style placeholders. */
  body: Record<string, string>;
  /** Sample values for the body placeholders, in order — required by Meta to submit a template with variables. */
  sampleValues?: string[];
  /** Relative path under `assets/templates/<pack.key>/`, for an image/document header. Resolving this to a sendable URL is not wired yet — see STATUS.md. */
  assetFile?: string;
}

export interface PackOfferSpec {
  key: string;
  title: I18nText;
  discountText: I18nText;
  expiryDays: number;
}

export interface PackSeasonalIdea {
  occasion: string;
  /** 1 = January … 12 = December. */
  month: number;
  suggestedTemplateKey: string;
  idea: I18nText;
}

export interface IndustryPackManifest {
  key: string;
  name: I18nText;
  description: I18nText;
  icon: string;
  /** True for a pack whose flow writes to `leads` (set_lead steps) rather than just tagging contacts. */
  isLeadBusiness: boolean;
  /** The flow graph(s) — what apply-pack.ts actually compiles and writes. */
  definition: PackDefinition;
  templates: PackTemplateSpec[];
  defaultOffers: PackOfferSpec[];
  quickReplies: I18nText[];
  catalogCategories: string[];
  leadStages?: string[];
  seasonalIdeas: PackSeasonalIdea[];
  /** Relative paths under `assets/templates/<key>/` the owner is expected to replace in the UI. */
  assetPlaceholders: string[];
}
