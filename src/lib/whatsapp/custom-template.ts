/**
 * Settings → Templates → "New Template" → "Submit to WhatsApp" — a
 * user-authored template (any name/category/language/header/buttons),
 * as opposed to templates.ts's TEMPLATE_DEFS fixed catalog. Meta's
 * name rule and the sequential-{{n}}-with-examples rule are the same
 * ones validateTemplateDef enforces for the standard templates; this
 * is the general-purpose version that also covers a TEXT header's
 * own variable and an optional IMAGE header's uploaded handle.
 *
 * Split out of templates.ts (which stayed close to 400 lines once
 * this grew) rather than merged in, so the standard-catalog module
 * and the free-form one stay independently readable.
 */

import {
  META_API_BASE,
  metaErrorMessage,
  extractBodyVariableIndices,
  bodyStartsOrEndsWithVariable,
  isValidTemplateName,
  uploadHeaderMedia,
  HEADER_MEDIA_DEFAULT_MIME,
  type HeaderMediaKind,
} from './templates'

export class CustomTemplateValidationError extends Error {
  field?: string
  constructor(message: string, field?: string) {
    super(message)
    this.field = field
  }
}

/** Meta template names: lowercase letters/digits/underscores only.
 *  Turns whatever a user types ("Order Confirmation!") into something
 *  that will actually pass isValidTemplateName ("order_confirmation")
 *  instead of making them guess the exact character set by hand. */
const HEADER_MEDIA_FORMAT: Record<HeaderMediaKind, string> = {
  image: 'IMAGE',
  video: 'VIDEO',
  document: 'DOCUMENT',
}

function isHeaderMediaType(type: CustomTemplateInput['headerType']): type is HeaderMediaKind {
  return type === 'image' || type === 'video' || type === 'document'
}

export function normalizeTemplateName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

export interface CustomTemplateInput {
  name: string
  language: string
  category: 'MARKETING' | 'UTILITY'
  headerType: 'none' | 'text' | HeaderMediaKind
  headerText?: string
  /** Required iff headerText contains {{1}}. */
  headerExample?: string
  bodyText: string
  /** One example value per {{n}} in bodyText, in order. */
  bodyExamples: string[]
  footerText?: string
  /** Quick-reply button labels — Meta allows at most 3. */
  buttons?: string[]
}

/** Throws CustomTemplateValidationError (with a `field` the UI can
 *  attach the message to) on the first problem found. */
export function validateCustomTemplateInput(input: CustomTemplateInput): void {
  if (!isValidTemplateName(input.name)) {
    throw new CustomTemplateValidationError(
      `Template name must be lowercase letters, digits, and underscores only (got "${input.name}").`,
      'name',
    )
  }
  if (!input.bodyText.trim()) {
    throw new CustomTemplateValidationError('Body text is required.', 'bodyText')
  }
  if (bodyStartsOrEndsWithVariable(input.bodyText)) {
    throw new CustomTemplateValidationError('Body must not start or end with a variable.', 'bodyText')
  }
  const bodyIndices = extractBodyVariableIndices(input.bodyText)
  const expectedBody = bodyIndices.map((_, i) => i + 1)
  if (!bodyIndices.every((v, i) => v === expectedBody[i])) {
    throw new CustomTemplateValidationError(
      `Body variables must be sequential starting at {{1}} (got ${bodyIndices.join(',') || 'none'}).`,
      'bodyText',
    )
  }
  if (bodyIndices.length !== input.bodyExamples.length) {
    throw new CustomTemplateValidationError(
      `Body has ${bodyIndices.length} variable(s) but ${input.bodyExamples.length} sample value(s) were given.`,
      'bodyExamples',
    )
  }
  if (bodyIndices.length > 0 && input.bodyExamples.some((e) => !e.trim())) {
    throw new CustomTemplateValidationError('Every body variable needs a sample value.', 'bodyExamples')
  }

  if (input.headerType === 'text') {
    const headerText = input.headerText ?? ''
    if (!headerText.trim()) {
      throw new CustomTemplateValidationError('Header text is required.', 'headerText')
    }
    const headerIndices = extractBodyVariableIndices(headerText)
    if (headerIndices.length > 1) {
      throw new CustomTemplateValidationError('Header text supports at most one variable.', 'headerText')
    }
    if (headerIndices.length === 1 && headerIndices[0] !== 1) {
      throw new CustomTemplateValidationError('Header variable must be {{1}}.', 'headerText')
    }
    if (headerIndices.length === 1 && !(input.headerExample ?? '').trim()) {
      throw new CustomTemplateValidationError('Header variable needs a sample value.', 'headerExample')
    }
  }
  if (input.buttons && input.buttons.length > 3) {
    throw new CustomTemplateValidationError('At most 3 quick-reply buttons are allowed.', 'buttons')
  }
}

/** The Cloud API message_templates POST body for a user-authored
 *  template. `headerMediaHandle` is the resumable-upload handle from
 *  uploadHeaderMedia — required (by the caller, not this function)
 *  when headerType is 'image'/'video'/'document'. */
export function buildCustomTemplatePayload(
  input: CustomTemplateInput,
  headerMediaHandle?: string,
): Record<string, unknown> {
  validateCustomTemplateInput(input)
  const components: Record<string, unknown>[] = []

  if (input.headerType === 'text') {
    const headerIndices = extractBodyVariableIndices(input.headerText ?? '')
    components.push({
      type: 'HEADER',
      format: 'TEXT',
      text: input.headerText,
      ...(headerIndices.length ? { example: { header_text: [input.headerExample] } } : {}),
    })
  } else if (isHeaderMediaType(input.headerType)) {
    if (!headerMediaHandle) {
      throw new CustomTemplateValidationError(
        `Header ${input.headerType} is required for a ${input.headerType} header.`,
        'headerMedia',
      )
    }
    components.push({
      type: 'HEADER',
      format: HEADER_MEDIA_FORMAT[input.headerType],
      example: { header_handle: [headerMediaHandle] },
    })
  }

  components.push({
    type: 'BODY',
    text: input.bodyText,
    ...(input.bodyExamples.length ? { example: { body_text: [input.bodyExamples] } } : {}),
  })

  if (input.footerText?.trim()) {
    components.push({ type: 'FOOTER', text: input.footerText.trim() })
  }

  if (input.buttons && input.buttons.length > 0) {
    components.push({ type: 'BUTTONS', buttons: input.buttons.map((text) => ({ type: 'QUICK_REPLY', text })) })
  }

  return { name: input.name, language: input.language, category: input.category, components }
}

export interface CreateCustomTemplateResult {
  success: boolean
  id?: string
  status?: string
  error?: string
  errorUserMsg?: string
  field?: string
}

/**
 * Submits a user-authored template to Meta — the thing Settings →
 * Templates → New Template never actually did before (it only wrote
 * a local Draft row). Returns a structured result either way instead
 * of throwing, so the API route can tell a validation problem (400,
 * field-attributable) apart from a genuine Meta rejection (also
 * surfaced, never silently swallowed) without a try/catch per caller.
 */
export async function createCustomTemplate(args: {
  wabaId: string
  accessToken: string
  /** Only required when input.headerType is 'image'/'video'/'document'. */
  appId?: string
  input: CustomTemplateInput
  /** Raw bytes for an image/video/document header. */
  headerMediaBuffer?: Buffer<ArrayBuffer>
  /** Defaults to a sensible MIME per headerType if omitted. */
  headerMediaMimeType?: string
}): Promise<CreateCustomTemplateResult> {
  const { wabaId, accessToken, appId, input, headerMediaBuffer, headerMediaMimeType } = args

  let headerMediaHandle: string | undefined
  if (isHeaderMediaType(input.headerType)) {
    if (!headerMediaBuffer) {
      return {
        success: false,
        error: `Header ${input.headerType} is required for a ${input.headerType} header.`,
        field: 'headerMedia',
      }
    }
    if (!appId) {
      return { success: false, error: 'META_APP_ID is not configured on the server.', field: 'headerMedia' }
    }
    try {
      headerMediaHandle = await uploadHeaderMedia({
        appId,
        accessToken,
        buffer: headerMediaBuffer,
        mimeType: headerMediaMimeType ?? HEADER_MEDIA_DEFAULT_MIME[input.headerType],
      })
    } catch (e) {
      return { success: false, error: (e as Error).message, field: 'headerMedia' }
    }
  }

  let payload: Record<string, unknown>
  try {
    payload = buildCustomTemplatePayload(input, headerMediaHandle)
  } catch (e) {
    const err = e as CustomTemplateValidationError
    return { success: false, error: err.message, field: err.field }
  }

  const res = await fetch(`${META_API_BASE}/${wabaId}/message_templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(payload),
  })
  const json = await res.json().catch(() => null)
  if (res.ok) {
    return { success: true, id: json?.id, status: json?.status ?? 'PENDING' }
  }
  const err = (json as { error?: { message?: string; error_user_msg?: string } } | null)?.error
  return { success: false, error: err?.message ?? metaErrorMessage(json), errorUserMsg: err?.error_user_msg }
}
