/**
 * Parses Meta's `errors[]` array (present on a webhook status object
 * when `status === 'failed'`) and maps common error codes to a plain-
 * English hint for the UI. Shared by the webhook's status handler
 * (persisting the parsed fields) and the inbox/broadcast UI
 * (rendering the hint).
 *
 * https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
 */

export interface MetaStatusError {
  code: string | null
  title: string | null
  detail: string | null
  raw: unknown
}

interface RawMetaError {
  code?: number
  title?: string
  message?: string
  error_data?: { details?: string }
}

/**
 * Meta sends `errors` as an array (one element in practice for a
 * status callback) — only the first is surfaced in the UI, but `raw`
 * keeps the whole array for anyone who needs the rest later.
 */
export function parseMetaStatusError(errors: unknown): MetaStatusError | null {
  if (!Array.isArray(errors) || errors.length === 0) return null
  const first = errors[0] as RawMetaError | undefined
  if (!first) return null

  return {
    code: first.code !== undefined ? String(first.code) : null,
    title: first.title ?? null,
    detail: first.error_data?.details ?? first.message ?? null,
    raw: errors,
  }
}

/**
 * Plain-English hints for the error codes support sees most often.
 * Not exhaustive — Meta has hundreds of codes; this is the list this
 * project has actually hit or expects to.
 */
export const META_ERROR_HINTS: Record<string, string> = {
  '131047': 'Outside the 24-hour customer service window — the customer needs to message first, or send a template instead.',
  '131026': 'Message undeliverable — the number may not have WhatsApp, or is unreachable right now.',
  '132000': "Template parameter count mismatch — the template's {{n}} placeholders don't match the params sent.",
  '132001': 'Template does not exist in that language — it may not be approved under the language code used, or the name is wrong.',
  '132012': 'Template parameter format mismatch — likely a missing/incorrect header parameter (e.g. no image provided for an IMAGE header).',
  '131049': "Meta chose not to deliver this message (its own anti-spam/quality heuristic) — not a config error on our side.",
  '131056': 'Rate limit hit — too many messages sent to this number in a short window.',
  '470': "The customer opted out of marketing messages (WhatsApp's own preference, separate from our STOP keyword).",
  '131050': 'The user opted out of marketing messages.',
}

export function getErrorHint(code: string | number | null | undefined): string | undefined {
  if (code === null || code === undefined) return undefined
  return META_ERROR_HINTS[String(code)]
}
