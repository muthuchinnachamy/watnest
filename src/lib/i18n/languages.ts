/**
 * Single source of truth for which languages the flow-pack system
 * knows about and which of those are actually enabled. Extending to
 * kn/te/hi (INDUSTRY_FLOW_PACKS.md point 9) means adding a row here —
 * no engine or migration change, since every DB CHECK that touches a
 * language code (contacts.language, migration 061) was widened to a
 * format check rather than an enum for exactly this reason.
 */

export interface LanguageDef {
  code: string;
  label: string;
  enabled: boolean;
}

export const LANGUAGES: readonly LanguageDef[] = [
  { code: "en", label: "English", enabled: true },
  { code: "ta", label: "Tamil", enabled: true },
  { code: "ml", label: "Malayalam", enabled: false },
] as const;

export const ENABLED_LANGUAGE_CODES: readonly string[] = LANGUAGES.filter(
  (l) => l.enabled,
).map((l) => l.code);

export const DEFAULT_LANGUAGE_CODE = "en";

export function isEnabledLanguage(code: string): boolean {
  return ENABLED_LANGUAGE_CODES.includes(code);
}

/**
 * A pack/flow i18n string map: one entry per language code it ships
 * text for. Validated (pack-validate.ts) to cover every code in
 * `ENABLED_LANGUAGE_CODES` plus a NEEDS_REVIEW placeholder for every
 * disabled-but-declared one (ml today).
 */
export type I18nText = Record<string, string>;

/** Marker prefix packs use for a disabled language's placeholder text. */
export const NEEDS_REVIEW_PREFIX = "NEEDS_REVIEW: ";

/**
 * Picks the best available string out of an i18n map for `preferred`,
 * falling back to the business's configured languages in order, then
 * to DEFAULT_LANGUAGE_CODE, then to whatever key happens to exist.
 * Never throws — a flow must never get stuck because one language's
 * text is missing.
 */
export function resolveI18nText(
  text: I18nText | string,
  preferred: string | null | undefined,
  businessLanguages: readonly string[] = [],
): string {
  if (typeof text === "string") return text;
  const order = [preferred, ...businessLanguages, DEFAULT_LANGUAGE_CODE].filter(
    (c): c is string => Boolean(c),
  );
  for (const code of order) {
    const v = text[code];
    if (v) return v;
  }
  const firstKey = Object.keys(text)[0];
  return firstKey ? text[firstKey] : "";
}
