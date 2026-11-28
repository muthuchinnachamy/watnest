import crypto from 'node:crypto'

/**
 * Verify the HMAC-SHA256 signature Meta attaches to webhook POSTs.
 *
 * Meta signs the raw request body with your App Secret and sends the
 * result in the `x-hub-signature-256: sha256=<hex>` header. Without
 * verification, anyone who knows our webhook URL can POST fabricated
 * status updates and drift broadcast counts arbitrarily.
 *
 * Reference:
 *   https://developers.facebook.com/docs/graph-api/webhooks/getting-started#verify-payloads
 *
 * Contract:
 *   `META_APP_SECRET` is **required**. If it's missing we fail closed —
 *   every request is rejected until the operator configures the
 *   secret. A previous version fell open with a warning log, which is
 *   unsafe for a public template: anyone who forgets the env var would
 *   be running a fully spoofable webhook.
 */
export function verifyMetaWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
): boolean {
  const secret = process.env.META_APP_SECRET
  if (!secret) {
    console.error(
      '[webhook] META_APP_SECRET is not set — rejecting request. ' +
        'Configure the env var (Meta → App Settings → Basic → App Secret) ' +
        'to enable signature verification.',
    )
    return false
  }

  if (!signatureHeader) return false
  if (!signatureHeader.startsWith('sha256=')) return false

  const expected =
    'sha256=' +
    crypto.createHmac('sha256', secret).update(rawBody).digest('hex')

  const a = Buffer.from(signatureHeader)
  const b = Buffer.from(expected)
  // Bail if lengths differ — timingSafeEqual throws otherwise.
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

/**
 * Verify the `hub.verify_token` Meta sends on the GET subscribe
 * handshake (webhook/route.ts's GET handler) against a single
 * production-wide `WHATSAPP_WEBHOOK_VERIFY_TOKEN` env var, instead of
 * looking it up per-row in the legacy `whatsapp_config` table.
 *
 * Returns `null` (not `false`) when the env var is unset, so the
 * caller can tell "checked, didn't match" apart from "nothing to
 * check against" and fall back to the old `whatsapp_config`-row
 * lookup — that fallback stays dev-only in practice since a real
 * production deploy always sets this env var (see check-env.ts).
 */
export function verifyWebhookVerifyToken(suppliedToken: string): boolean | null {
  const expected = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN
  if (!expected) return null

  const a = Buffer.from(suppliedToken)
  const b = Buffer.from(expected)
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}
