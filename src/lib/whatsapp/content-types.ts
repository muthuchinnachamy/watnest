/**
 * The messages.content_type CHECK constraint (widened in migration 010
 * to add 'interactive' for button/list taps). Shared by the webhook
 * route's inbound-message handling and coexistence-webhook.ts's
 * echo/history handling — a leaf module (no other imports) so both
 * can depend on it without a circular import.
 */
export const CONTENT_TYPE_ALLOWLIST = new Set([
  'text', 'image', 'document', 'audio', 'video',
  'location', 'template', 'interactive',
])
