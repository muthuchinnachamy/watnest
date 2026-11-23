import { timingSafeEqual } from 'node:crypto';

/**
 * Shared secret check for every cron-triggered endpoint (the T6
 * broadcast worker, plus automations/cron and flows/cron). One
 * secret (`CRON_SECRET`) so a forked deployment only has to generate
 * and configure one value for every scheduled pinger, instead of a
 * different `*_CRON_SECRET` per feature.
 *
 * `AUTOMATION_CRON_SECRET` is accepted as a fallback purely so an
 * existing deployment that already set it doesn't break on upgrade —
 * new setups should just set `CRON_SECRET`.
 *
 * Reads the secret from the `x-cron-secret` header and compares with
 * `timingSafeEqual` — a plain `!==` leaks the secret byte-by-byte via
 * response-time differences to an attacker who can hit the endpoint
 * repeatedly.
 */
export function checkCronSecret(request: Request): boolean {
  const expected = process.env.CRON_SECRET || process.env.AUTOMATION_CRON_SECRET;
  if (!expected) return false;

  const supplied = request.headers.get('x-cron-secret') ?? '';
  const suppliedBuf = Buffer.from(supplied);
  const expectedBuf = Buffer.from(expected);

  return suppliedBuf.length === expectedBuf.length && timingSafeEqual(suppliedBuf, expectedBuf);
}
