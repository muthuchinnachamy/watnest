import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const runWorkerCycleMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/broadcasts/worker', () => ({ runWorkerCycle: runWorkerCycleMock }));
vi.mock('@/lib/broadcasts/admin-client', () => ({ supabaseAdmin: () => ({}) }));

const { POST } = await import('./route');

function makeRequest(headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/api/whatsapp/broadcast/worker', {
    method: 'POST',
    headers,
  });
}

const ORIGINAL_ENV = { ...process.env };

describe('POST /api/whatsapp/broadcast/worker', () => {
  beforeEach(() => {
    runWorkerCycleMock.mockReset();
    runWorkerCycleMock.mockResolvedValue({
      claimedTotal: 0,
      sent: 0,
      retried: 0,
      failed: 0,
      skippedNoConsent: 0,
      reaped: 0,
    });
    process.env.CRON_SECRET = 'test-secret';
    delete process.env.AUTOMATION_CRON_SECRET;
  });
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('rejects with 503 when no cron secret is configured', async () => {
    delete process.env.CRON_SECRET;
    const res = await POST(makeRequest({ 'x-cron-secret': 'anything' }));
    expect(res.status).toBe(503);
    expect(runWorkerCycleMock).not.toHaveBeenCalled();
  });

  it('rejects with 401 when the header is missing', async () => {
    const res = await POST(makeRequest());
    expect(res.status).toBe(401);
    expect(runWorkerCycleMock).not.toHaveBeenCalled();
  });

  it('rejects with 401 when the header does not match', async () => {
    const res = await POST(makeRequest({ 'x-cron-secret': 'wrong' }));
    expect(res.status).toBe(401);
    expect(runWorkerCycleMock).not.toHaveBeenCalled();
  });

  it('runs a worker cycle and returns its summary when the secret matches', async () => {
    runWorkerCycleMock.mockResolvedValue({
      claimedTotal: 3,
      sent: 2,
      retried: 1,
      failed: 0,
      skippedNoConsent: 0,
      reaped: 0,
    });
    const res = await POST(makeRequest({ 'x-cron-secret': 'test-secret' }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.sent).toBe(2);
    expect(runWorkerCycleMock).toHaveBeenCalledTimes(1);
  });

  it('accepts the legacy AUTOMATION_CRON_SECRET as a fallback', async () => {
    delete process.env.CRON_SECRET;
    process.env.AUTOMATION_CRON_SECRET = 'legacy-secret';
    const res = await POST(makeRequest({ 'x-cron-secret': 'legacy-secret' }));
    expect(res.status).toBe(200);
  });

  it('returns 500 if the worker cycle throws', async () => {
    runWorkerCycleMock.mockRejectedValue(new Error('boom'));
    const res = await POST(makeRequest({ 'x-cron-secret': 'test-secret' }));
    expect(res.status).toBe(500);
  });
});
