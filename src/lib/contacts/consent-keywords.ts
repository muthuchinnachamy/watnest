export type ConsentKeywordClassification = 'opt_out' | 'opt_in';

export interface ConsentKeywordConfig {
  optOut: string[];
  optIn: string[];
}

/**
 * Platform defaults, English + Tamil (+ common Tanglish slang: "stop
 * pannu", "venam"). Kept in one object so a per-account override
 * (src/lib/contacts/consent-settings.ts) only ever has to replace
 * `optOut`/`optIn` wholesale, never merge against this list.
 */
export const DEFAULT_CONSENT_KEYWORDS: ConsentKeywordConfig = {
  optOut: [
    'stop',
    'stop all',
    'unsubscribe',
    'cancel',
    'end',
    'quit',
    'no more',
    'நிறுத்து',
    'நிறுத்தவும்',
    'வேண்டாம்',
    'stop pannu',
    'venam',
  ],
  optIn: ['start', 'yes', 'offers', 'offer', 'subscribe', 'ஆம்', 'சரி', 'வேண்டும்'],
};

/**
 * Collapse a message to a comparable canonical form: Unicode-
 * normalized, trimmed, lowercased, punctuation/emoji stripped,
 * whitespace collapsed.
 *
 * `\p{M}` (combining marks) MUST stay alongside `\p{L}`/`\p{N}` in
 * the keep-set — Tamil vowel signs and the virama (புள்ளி) are mark
 * characters, not letters, under Unicode. Stripping them without
 * `\p{M}` corrupts every Tamil word still being accepted in the
 * replacement's "keep" set but discards the ones that are not (e.g.
 * "நிறுத்து" silently became "நறதத" during development — caught by
 * testing the exact keyword list against this function, not by
 * inspection).
 */
function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Classify an inbound message as a built-in opt-out/opt-in keyword.
 * Matches the WHOLE normalized message against the configured list —
 * never a substring — so "don't stop sending" does not match "stop".
 * Returns null for anything else (the common case; callers should
 * treat that as "not a consent keyword", not an error).
 */
export function classifyConsentKeyword(
  text: string,
  config: ConsentKeywordConfig = DEFAULT_CONSENT_KEYWORDS,
): ConsentKeywordClassification | null {
  const normalized = normalize(text);
  if (!normalized) return null;

  const optOut = config.optOut.length ? config.optOut : DEFAULT_CONSENT_KEYWORDS.optOut;
  const optIn = config.optIn.length ? config.optIn : DEFAULT_CONSENT_KEYWORDS.optIn;

  if (optOut.some((k) => normalize(k) === normalized)) return 'opt_out';
  if (optIn.some((k) => normalize(k) === normalized)) return 'opt_in';
  return null;
}
