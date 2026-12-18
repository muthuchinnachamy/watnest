/**
 * WACRM's standard WhatsApp message templates — shared by
 * scripts/create-templates.ts (the CLI, env-var driven) and
 * src/app/api/whatsapp/templates/create-standard/route.ts (the
 * Settings → Templates "Create standard templates" button,
 * per-business via account-resolver). Pulled out of the CLI script
 * (M1-4) so both call the exact same payload builder and creation
 * loop instead of drifting.
 *
 * SECURITY: never log the access token or app secret — only masked
 * previews, same convention as scripts/lib/meta-client.ts.
 */

const META_API_VERSION = 'v21.0'
export const META_API_BASE = `https://graph.facebook.com/${META_API_VERSION}`

export interface TemplateDef {
  name: string
  language: string
  body: string
  /** One example value per {{n}} placeholder, in order. */
  bodyExamples: string[]
  footer: string
  quickReplyText: string
}

/**
 * Copy is exactly as specified — not paraphrased — including emoji
 * and line breaks. `quickReplyText` is purely the visible button
 * label; it has no bearing on which T8 button_action a broadcast
 * using this template fires (that's chosen per-broadcast in the
 * wizard's Button Action dropdown, independent of template content).
 *
 * The _v1 definitions predate this file (hand-created in WhatsApp
 * Manager, no IMAGE header) and are kept only as a record of why the
 * _v2 siblings exist — this module never creates a _v1 template.
 */
export const TEMPLATE_DEFS: TemplateDef[] = [
  {
    name: 'offer_image_v2',
    language: 'en',
    body: 'Hi {{1}}, a special offer from {{2}} 🎉\n{{3}}\nValid till {{4}}. Tap below to claim.',
    bodyExamples: ['Priya', 'Sri X Textiles', '20% off on all kurtis', 'Sunday'],
    footer: 'Reply STOP to unsubscribe',
    quickReplyText: 'Claim offer',
  },
  {
    name: 'offer_image_ta_v2',
    language: 'ta',
    body: 'வணக்கம் {{1}}, {{2}} வழங்கும் சிறப்பு சலுகை 🎉\n{{3}}\n{{4}} வரை மட்டும். கீழே தட்டி சலுகையைப் பெறுங்கள்.',
    bodyExamples: ['பிரியா', 'ஸ்ரீ X டெக்ஸ்டைல்ஸ்', 'அனைத்து குர்த்திகளுக்கும் 20% தள்ளுபடி', 'ஞாயிறு'],
    footer: 'நிறுத்த STOP என அனுப்பவும்',
    quickReplyText: 'சலுகை பெற',
  },
  {
    name: 'new_arrivals_v2',
    language: 'en',
    body: 'Hi {{1}}, new arrivals just landed at {{2}} ✨\n{{3}}\nVisit us this week!',
    bodyExamples: ['Priya', 'Sri X Textiles', 'Pongal silk sarees and kurtis'],
    footer: 'Reply STOP to unsubscribe',
    quickReplyText: 'Get details',
  },
  {
    // site_visit_v1 (builder vertical) has the same no-header gap as
    // offer_image_v1/new_arrivals_v1 — create v2 with an IMAGE header,
    // same body/footer/button as v1.
    name: 'site_visit_v2',
    language: 'en',
    body: 'Hi {{1}}, {{2}} has a new project for you 🏡\n{{3}}\nTap below to book a site visit.',
    bodyExamples: ['Ramesh', 'Sri X Builders', '2BHK villas at Saravanampatti'],
    footer: 'Reply STOP to unsubscribe',
    quickReplyText: 'Book site visit',
  },
]

export class TemplateDefError extends Error {}

/** Sorted, de-duplicated {{n}} indices referenced in the body. */
export function extractBodyVariableIndices(body: string): number[] {
  const matches = [...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]))
  return [...new Set(matches)].sort((a, b) => a - b)
}

export function bodyStartsOrEndsWithVariable(body: string): boolean {
  const trimmed = body.trim()
  return /^\{\{\d+\}\}/.test(trimmed) || /\{\{\d+\}\}$/.test(trimmed)
}

/** Meta template names: lowercase letters, digits, underscores only. */
export function isValidTemplateName(name: string): boolean {
  return /^[a-z0-9_]+$/.test(name)
}

/** Throws TemplateDefError on the first problem found: name shape,
 *  start/end variable, variable/example count match, sequential
 *  numbering. */
export function validateTemplateDef(def: TemplateDef): void {
  if (!isValidTemplateName(def.name)) {
    throw new TemplateDefError(`Template name "${def.name}" must be lowercase letters, digits, and underscores only.`)
  }
  if (bodyStartsOrEndsWithVariable(def.body)) {
    throw new TemplateDefError(`Template "${def.name}": body must not start or end with a variable.`)
  }
  const indices = extractBodyVariableIndices(def.body)
  const expectedSequence = indices.map((_, i) => i + 1)
  const isSequential = indices.every((v, i) => v === expectedSequence[i])
  if (!isSequential) {
    throw new TemplateDefError(
      `Template "${def.name}": body variables must be sequential starting at {{1}} (got ${indices.join(',') || 'none'}).`,
    )
  }
  if (indices.length !== def.bodyExamples.length) {
    throw new TemplateDefError(
      `Template "${def.name}": body has ${indices.length} variable(s) but ${def.bodyExamples.length} example(s) were given.`,
    )
  }
}

/** The Cloud API message_templates POST body — MARKETING category,
 *  IMAGE header using the (shared, reused) header handle, BODY with
 *  its example values, FOOTER, and one QUICK_REPLY button. */
export function buildTemplatePayload(def: TemplateDef, headerHandle: string): Record<string, unknown> {
  validateTemplateDef(def)
  return {
    name: def.name,
    language: def.language,
    category: 'MARKETING',
    components: [
      { type: 'HEADER', format: 'IMAGE', example: { header_handle: [headerHandle] } },
      { type: 'BODY', text: def.body, example: { body_text: [def.bodyExamples] } },
      { type: 'FOOTER', text: def.footer },
      { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: def.quickReplyText }] },
    ],
  }
}

/**
 * T9's owner-notification template — UTILITY category (not subject to
 * the marketing 24h-window/opt-in rules), no image header, no buttons,
 * sent from Watnest's own number (src/lib/reports/reports-sender.ts)
 * rather than through a shop's whatsapp_accounts row. Kept separate
 * from TEMPLATE_DEFS/buildTemplatePayload because those hardcode a
 * MARKETING category with an IMAGE header and a QUICK_REPLY button —
 * reshaping them for one UTILITY, header-less template would risk the
 * existing marketing templates more than it'd save.
 */
export interface UtilityTemplateDef {
  name: string
  language: string
  body: string
  /** One example value per {{n}} placeholder, in order. */
  bodyExamples: string[]
}

/** Body variables, in order: owner name, business name, period label,
 *  opt-ins, broadcasts, claims (coupons issued), redeemed, /reports link. */
export const RESULTS_SUMMARY_TEMPLATE: UtilityTemplateDef = {
  name: 'results_summary_v1',
  language: 'en',
  body:
    'Hi {{1}}, here is the {{3}} results summary for {{2}}:\n' +
    'New opt-ins: {{4}}\n' +
    'Broadcasts sent: {{5}}\n' +
    'Claims: {{6}}\n' +
    'Redeemed: {{7}}\n' +
    'Full report: {{8}}',
  bodyExamples: ['Priya', 'Sri X Textiles', 'November 2026', '12', '3', '8', '5', 'https://app.watnest.com/reports'],
}

export function buildUtilityTemplatePayload(def: UtilityTemplateDef): Record<string, unknown> {
  if (!isValidTemplateName(def.name)) {
    throw new TemplateDefError(`Template name "${def.name}" must be lowercase letters, digits, and underscores only.`)
  }
  if (bodyStartsOrEndsWithVariable(def.body)) {
    throw new TemplateDefError(`Template "${def.name}": body must not start or end with a variable.`)
  }
  const indices = extractBodyVariableIndices(def.body)
  const expectedSequence = indices.map((_, i) => i + 1)
  const isSequential = indices.every((v, i) => v === expectedSequence[i])
  if (!isSequential) {
    throw new TemplateDefError(
      `Template "${def.name}": body variables must be sequential starting at {{1}} (got ${indices.join(',') || 'none'}).`,
    )
  }
  if (indices.length !== def.bodyExamples.length) {
    throw new TemplateDefError(
      `Template "${def.name}": body has ${indices.length} variable(s) but ${def.bodyExamples.length} example(s) were given.`,
    )
  }
  return {
    name: def.name,
    language: def.language,
    category: 'UTILITY',
    components: [{ type: 'BODY', text: def.body, example: { body_text: [def.bodyExamples] } }],
  }
}

/**
 * Creates (or skips, if it already exists) one UTILITY template —
 * no header image upload needed, unlike createStandardTemplates.
 * Used by scripts/create-templates.ts for results_summary_v1.
 */
export async function createUtilityTemplate(args: {
  wabaId: string
  accessToken: string
  def: UtilityTemplateDef
}): Promise<TemplateResultRow> {
  const { wabaId, accessToken, def } = args

  const existingRes = await fetch(
    `${META_API_BASE}/${wabaId}/message_templates?fields=name,language,status&limit=200`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  )
  const existingJson = await existingRes.json().catch(() => null)
  if (!existingRes.ok) {
    throw new Error(`Failed to list existing templates: ${existingRes.status} ${metaErrorMessage(existingJson)}`)
  }
  const existing = (existingJson?.data ?? []) as Array<{ name: string; language: string; status: string }>
  const match = existing.find((t) => t.name === def.name && t.language === def.language)
  if (match) {
    return { name: def.name, language: def.language, result: `skipped (already exists, status=${match.status})` }
  }

  let payload: Record<string, unknown>
  try {
    payload = buildUtilityTemplatePayload(def)
  } catch (e) {
    return { name: def.name, language: def.language, result: `failed (invalid definition: ${(e as Error).message})` }
  }

  const res = await fetch(`${META_API_BASE}/${wabaId}/message_templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(payload),
  })
  const json = await res.json().catch(() => null)
  if (res.ok) {
    return { name: def.name, language: def.language, result: `created (id=${json?.id ?? '?'}, status=${json?.status ?? 'PENDING'})` }
  }
  return { name: def.name, language: def.language, result: `failed: ${metaErrorMessage(json)}` }
}

export function metaErrorMessage(json: unknown): string {
  const err = (json as { error?: { message?: string; code?: number; error_subcode?: number } } | null)?.error
  if (!err) return '(no error detail)'
  return `${err.message ?? 'unknown'} (code ${err.code ?? '?'}${err.error_subcode ? `/${err.error_subcode}` : ''})`
}

/**
 * Meta's Resumable Upload API — two steps, used once per run to get a
 * header_handle every template's HEADER component reuses: (a) POST
 * /{app-id}/uploads starts a session with normal Bearer auth; (b)
 * POST /{upload_id} sends the bytes using the "OAuth" auth scheme
 * (not "Bearer") and a `file_offset` header — specific to this
 * endpoint, unlike every other Graph API call in this repo.
 * https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-message-templates
 */
export type HeaderMediaKind = 'image' | 'video' | 'document'

/** Default MIME type assumed for a header media kind when the caller
 *  doesn't know the exact one (e.g. the fixed-catalog JPEG sample). */
export const HEADER_MEDIA_DEFAULT_MIME: Record<HeaderMediaKind, string> = {
  image: 'image/jpeg',
  video: 'video/mp4',
  document: 'application/pdf',
}

/** General form of uploadHeaderImage below — any header media kind
 *  (image/video/document), not just JPEG images. */
export async function uploadHeaderMedia(args: {
  appId: string
  accessToken: string
  buffer: Buffer<ArrayBuffer>
  mimeType: string
  fileName?: string
}): Promise<string> {
  const { appId, accessToken, buffer, mimeType, fileName = 'template-header' } = args

  const startRes = await fetch(
    `${META_API_BASE}/${appId}/uploads?file_name=${encodeURIComponent(fileName)}&file_length=${buffer.byteLength}&file_type=${encodeURIComponent(mimeType)}`,
    { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` } },
  )
  const startJson = await startRes.json().catch(() => null)
  if (!startRes.ok || !startJson?.id) {
    throw new Error(`Failed to start upload session: ${startRes.status} ${metaErrorMessage(startJson)}`)
  }
  const uploadId = startJson.id as string

  const byteRes = await fetch(`${META_API_BASE}/${uploadId}`, {
    method: 'POST',
    headers: { Authorization: `OAuth ${accessToken}`, file_offset: '0', 'Content-Type': 'application/octet-stream' },
    body: buffer,
  })
  const byteJson = await byteRes.json().catch(() => null)
  if (!byteRes.ok || !byteJson?.h) {
    throw new Error(`Failed to upload media bytes: ${byteRes.status} ${metaErrorMessage(byteJson)}`)
  }
  return byteJson.h as string
}

/** JPEG-specific convenience wrapper kept for the fixed TEMPLATE_DEFS
 *  catalog (createStandardTemplates) — always a JPEG sample image. */
export async function uploadHeaderImage(args: {
  appId: string
  accessToken: string
  imageBuffer: Buffer<ArrayBuffer>
}): Promise<string> {
  return uploadHeaderMedia({
    appId: args.appId,
    accessToken: args.accessToken,
    buffer: args.imageBuffer,
    mimeType: HEADER_MEDIA_DEFAULT_MIME.image,
    fileName: 'template-sample.jpg',
  })
}

export interface TemplateResultRow {
  name: string
  language: string
  result: string
}

export interface CreateStandardTemplatesArgs {
  wabaId: string
  accessToken: string
  appId: string
  /** The header image's bytes — the caller resolves these however fits
   *  its context (a local file for the CLI, a fetch()'d Storage URL
   *  for the Settings route) rather than this module assuming a
   *  filesystem path. */
  imageBuffer: Buffer<ArrayBuffer>
  /** Only consider these template names; defaults to all of TEMPLATE_DEFS. */
  only?: string[]
}

/**
 * Lists existing (name, language) pairs on the WABA, uploads the
 * header image once, then creates every missing template — skipping
 * ones that already exist (any status) and continuing past a single
 * template's failure rather than aborting the whole run. Shared by
 * the CLI (scripts/create-templates.ts) and the Settings "Create
 * standard templates" button.
 */
export async function createStandardTemplates(args: CreateStandardTemplatesArgs): Promise<TemplateResultRow[]> {
  const { wabaId, accessToken, appId, imageBuffer, only } = args

  let defs = TEMPLATE_DEFS
  if (only) {
    defs = TEMPLATE_DEFS.filter((d) => only.includes(d.name))
  }
  if (defs.length === 0) return []

  const existingRes = await fetch(
    `${META_API_BASE}/${wabaId}/message_templates?fields=name,language,status&limit=200`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  )
  const existingJson = await existingRes.json().catch(() => null)
  if (!existingRes.ok) {
    throw new Error(`Failed to list existing templates: ${existingRes.status} ${metaErrorMessage(existingJson)}`)
  }
  const existing = (existingJson?.data ?? []) as Array<{ name: string; language: string; status: string }>
  const existingStatus = new Map(existing.map((t) => [`${t.name}::${t.language}`, t.status]))

  const results: TemplateResultRow[] = []
  const toCreate: TemplateDef[] = []
  for (const def of defs) {
    const status = existingStatus.get(`${def.name}::${def.language}`)
    if (status) {
      results.push({ name: def.name, language: def.language, result: `skipped (already exists, status=${status})` })
    } else {
      toCreate.push(def)
    }
  }
  if (toCreate.length === 0) return results

  let headerHandle: string
  try {
    headerHandle = await uploadHeaderImage({ appId, accessToken, imageBuffer })
  } catch (e) {
    const message = (e as Error).message
    for (const def of toCreate) {
      results.push({ name: def.name, language: def.language, result: `failed (image upload: ${message})` })
    }
    return results
  }

  for (const def of toCreate) {
    let payload: Record<string, unknown>
    try {
      payload = buildTemplatePayload(def, headerHandle)
    } catch (e) {
      results.push({ name: def.name, language: def.language, result: `failed (invalid definition: ${(e as Error).message})` })
      continue
    }

    const res = await fetch(`${META_API_BASE}/${wabaId}/message_templates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    })
    const json = await res.json().catch(() => null)
    if (res.ok) {
      results.push({ name: def.name, language: def.language, result: `created (id=${json?.id ?? '?'}, status=${json?.status ?? 'PENDING'})` })
    } else {
      results.push({ name: def.name, language: def.language, result: `failed: ${metaErrorMessage(json)}` })
    }
  }

  return results
}
