import { MetaApiError, type MetaSendResult, type TemplateHeaderImage, type TemplateButtonParam } from '@/lib/whatsapp/meta-api'

/**
 * T7 follow-ups — wraps one template send with two independent,
 * at-most-once retries so a transient/config issue doesn't fail the
 * whole send outright:
 *   (a) language fallback — the requested language has no approved
 *       template variant -> retry once in `fallbackLanguage` ('en');
 *       if that also fails the same way, throw a clear error instead
 *       of Meta's raw one.
 *   (b) media re-upload — a cached header image media id was
 *       rejected/expired on Meta's side -> re-upload once and retry
 *       the send with the fresh id.
 * Used by both the broadcast worker (T6/T7) and the automations
 * engine's template sends (src/lib/automations/meta-send.ts).
 */

export const TEMPLATE_LANGUAGE_FALLBACK = 'en'

export interface SendTemplateArgs {
  phoneNumberId: string
  accessToken: string
  to: string
  templateName: string
  language?: string
  params?: string[]
  headerImage?: TemplateHeaderImage
  buttons?: TemplateButtonParam[]
}

export type SendTemplateFn = (args: SendTemplateArgs) => Promise<MetaSendResult>

/** Meta's code for "this template has no approved version in the
 *  requested language" — sending a template+language combo that was
 *  never submitted/approved under that language.
 *  https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes */
const TEMPLATE_LANGUAGE_NOT_FOUND_CODE = 132001

export function isTemplateLanguageError(err: unknown): boolean {
  if (err instanceof MetaApiError && err.code === TEMPLATE_LANGUAGE_NOT_FOUND_CODE) return true
  const message = err instanceof Error ? err.message : String(err)
  return /does not exist in the translation/i.test(message)
}

/** Meta codes seen when a previously-valid media id is rejected at
 *  send time (expired, deleted, or otherwise invalidated) — distinct
 *  from an upload-time failure, which throws before we ever get a
 *  media id to cache. The message-substring check is a deliberate
 *  fallback since Meta's exact code for this case isn't officially
 *  pinned down the way 132001 is. */
const MEDIA_ERROR_CODES = new Set([131052, 131053])

export function isMediaError(err: unknown): boolean {
  if (err instanceof MetaApiError && err.code !== undefined && MEDIA_ERROR_CODES.has(err.code)) return true
  const message = err instanceof Error ? err.message : String(err)
  return /\bmedia\b/i.test(message)
}

export interface SendTemplateFallbackDeps {
  send: SendTemplateFn
  /** Re-uploads the header image and returns the new Meta media id.
   *  Only called when the original send used a headerImage `id` and
   *  failed with a media error. Omit when the broadcast has no
   *  header image, or there's nothing to re-upload from. */
  reuploadHeaderImage?: () => Promise<string>
  fallbackLanguage?: string
}

export async function sendTemplateWithFallbacks(
  args: SendTemplateArgs,
  deps: SendTemplateFallbackDeps,
): Promise<MetaSendResult> {
  const fallbackLanguage = deps.fallbackLanguage ?? TEMPLATE_LANGUAGE_FALLBACK

  try {
    return await deps.send(args)
  } catch (err) {
    if (isTemplateLanguageError(err) && args.language && args.language !== fallbackLanguage) {
      try {
        return await deps.send({ ...args, language: fallbackLanguage })
      } catch (fallbackErr) {
        if (isTemplateLanguageError(fallbackErr)) {
          throw new Error(
            `Template "${args.templateName}" has no approved variant in language "${args.language}" or fallback "${fallbackLanguage}".`,
          )
        }
        throw fallbackErr
      }
    }

    if (isMediaError(err) && args.headerImage && 'id' in args.headerImage && deps.reuploadHeaderImage) {
      const newMediaId = await deps.reuploadHeaderImage()
      return await deps.send({ ...args, headerImage: { id: newMediaId } })
    }

    throw err
  }
}
