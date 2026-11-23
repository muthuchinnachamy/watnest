import { describe, it, expect } from 'vitest';
import { MetaApiError } from '@/lib/whatsapp/meta-api';
import {
  classifyMetaError,
  shouldRetry,
  nextRunAt,
  BACKOFF_SCHEDULE_MS,
  MAX_RETRY_ATTEMPTS,
} from './retry';

describe('classifyMetaError', () => {
  it('classifies HTTP 429 as retryable', () => {
    expect(classifyMetaError(new MetaApiError('rate limited', 429))).toBe('retryable');
  });

  it('classifies HTTP 5xx as retryable', () => {
    expect(classifyMetaError(new MetaApiError('server error', 503))).toBe('retryable');
    expect(classifyMetaError(new MetaApiError('server error', 500))).toBe('retryable');
  });

  it.each([130429, 131048, 131056])(
    'classifies known rate-limit subcode %d as retryable even on HTTP 400',
    (subcode) => {
      expect(classifyMetaError(new MetaApiError('throttled', 400, 100, subcode))).toBe(
        'retryable',
      );
    },
  );

  it('classifies 131026 (undeliverable) as permanent', () => {
    expect(classifyMetaError(new MetaApiError('not a WhatsApp user', 400, 131, 131026))).toBe(
      'permanent',
    );
  });

  it('classifies an invalid-number / template error (no recognized subcode) as permanent', () => {
    expect(classifyMetaError(new MetaApiError('invalid parameter', 400, 100))).toBe('permanent');
  });

  it('classifies an unrecognized subcode on a 400 as permanent (default-deny retry)', () => {
    expect(classifyMetaError(new MetaApiError('something else', 400, 100, 999999))).toBe(
      'permanent',
    );
  });

  it('classifies a non-MetaApiError (network failure) as retryable', () => {
    expect(classifyMetaError(new Error('fetch failed'))).toBe('retryable');
    expect(classifyMetaError('not even an Error')).toBe('retryable');
  });
});

describe('shouldRetry / nextRunAt backoff schedule', () => {
  it('has three entries: 1m, 5m, 15m', () => {
    expect(BACKOFF_SCHEDULE_MS).toEqual([60_000, 300_000, 900_000]);
    expect(MAX_RETRY_ATTEMPTS).toBe(3);
  });

  it('retries after attempts 1, 2, and 3, but not after attempt 4', () => {
    expect(shouldRetry(1)).toBe(true);
    expect(shouldRetry(2)).toBe(true);
    expect(shouldRetry(3)).toBe(true);
    expect(shouldRetry(4)).toBe(false);
  });

  it('schedules retry #1 at +1m after attempt 1 fails', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    expect(nextRunAt(1, now).toISOString()).toBe('2026-01-01T00:01:00.000Z');
  });

  it('schedules retry #2 at +5m after attempt 2 fails', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    expect(nextRunAt(2, now).toISOString()).toBe('2026-01-01T00:05:00.000Z');
  });

  it('schedules retry #3 at +15m after attempt 3 fails', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    expect(nextRunAt(3, now).toISOString()).toBe('2026-01-01T00:15:00.000Z');
  });

  it('throws if asked to schedule past the exhausted schedule — caller bug, not a runtime case', () => {
    expect(() => nextRunAt(4)).toThrow(/MAX_RETRY_ATTEMPTS/);
  });
});
