import { MetaApiError } from '@/lib/whatsapp/meta-api';

/**
 * Meta error subcodes that mean "try again later" — all variants of
 * "you're sending too fast" rather than anything wrong with this
 * specific recipient/template:
 *   130429 — rate limit hit
 *   131048 — spam rate limit hit
 *   131056 — (phone, business) pair rate limit hit
 */
const RETRYABLE_SUBCODES = new Set([130429, 131048, 131056]);

export type ErrorClass = 'retryable' | 'permanent';

/**
 * Retryable: Meta's HTTP-level throttling (429/5xx) or one of the
 * known rate-limit subcodes above — none of these are the
 * recipient's fault, so trying again later is correct.
 *
 * Permanent (everything else, including an unrecognized subcode):
 * invalid number, 131026 (undeliverable — not a WhatsApp user),
 * template errors (bad params, unapproved template, …). Retrying
 * these would just burn the attempt budget for no reason, so the
 * default for anything not explicitly whitelisted is permanent.
 *
 * A non-MetaApiError (network failure, DNS, timeout — the fetch
 * itself never got a response) is the one exception: that's an
 * infrastructure problem, not a statement about this recipient, so
 * it's retryable.
 */
export function classifyMetaError(error: unknown): ErrorClass {
  if (error instanceof MetaApiError) {
    if (error.httpStatus === 429 || error.httpStatus >= 500) return 'retryable';
    if (error.errorSubcode !== undefined && RETRYABLE_SUBCODES.has(error.errorSubcode)) {
      return 'retryable';
    }
    return 'permanent';
  }
  return 'retryable';
}

/**
 * Delay before each successive retry — index 0 is the wait before
 * the 1st retry (after the initial attempt fails), etc. Three
 * entries = three retries max (1 initial attempt + 3 retries = 4
 * total tries before giving up).
 */
export const BACKOFF_SCHEDULE_MS = [60_000, 5 * 60_000, 15 * 60_000] as const;
export const MAX_RETRY_ATTEMPTS = BACKOFF_SCHEDULE_MS.length;

/**
 * `attemptCount` is 1-indexed and counts the attempt that just
 * failed (claim_broadcast_recipients increments it before the send
 * is even tried). Attempt 1 failing schedules retry #1 (60s out),
 * attempt 2 failing schedules retry #2 (5m out), attempt 3 failing
 * schedules retry #3 (15m out); attempt 4 failing has exhausted the
 * schedule and should be a terminal failure.
 */
export function shouldRetry(attemptCount: number): boolean {
  return attemptCount <= MAX_RETRY_ATTEMPTS;
}

export function nextRunAt(attemptCount: number, now: Date = new Date()): Date {
  const delayMs = BACKOFF_SCHEDULE_MS[attemptCount - 1];
  if (delayMs === undefined) {
    throw new Error(
      `nextRunAt called for attemptCount=${attemptCount}, past MAX_RETRY_ATTEMPTS=${MAX_RETRY_ATTEMPTS} — caller should have checked shouldRetry() first.`,
    );
  }
  return new Date(now.getTime() + delayMs);
}
