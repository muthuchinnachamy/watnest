/**
 * Registry of the 5 industry packs (INDUSTRY_FLOW_PACKS.md Part C).
 * Part D's apply/preview UI is the only consumer — nothing here is
 * imported by the flow engine itself.
 */

import { dressShopPack } from "./dress-shop";
import { realEstatePack } from "./real-estate";
import { groceryPack } from "./grocery";
import { restaurantCateringPack } from "./restaurant-catering";
import { digitalMarketingAgencyPack } from "./digital-marketing-agency";
import type { IndustryPackManifest } from "./types";

export const PACKS: Record<string, IndustryPackManifest> = {
  dress_shop: dressShopPack,
  real_estate: realEstatePack,
  grocery: groceryPack,
  restaurant_catering: restaurantCateringPack,
  digital_marketing_agency: digitalMarketingAgencyPack,
};

export function listPacks(): IndustryPackManifest[] {
  return Object.values(PACKS);
}

export function getPack(key: string): IndustryPackManifest | undefined {
  return PACKS[key];
}

export type { IndustryPackManifest, PackTemplateSpec, PackOfferSpec, PackSeasonalIdea, I18nText } from "./types";
