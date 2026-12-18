import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const runAutomationsCronMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/automations/engine', () => ({ runAutomationsCron: runAutomationsCronMock }));

const { POST } = await import('./route');

function makeRequest(headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/api/cron/automations', { method: 'POST', headers });
}

const ORIGINAL_ENV = { ...process.env };

describe('POST /api/cron/automations', () => {
  beforeEach(() => {
    runAutomationsCronMock.mockReset();
    runAutomationsCronMock.mockResolvedValue({ processed: 0 });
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
    expect(runAutomationsCronMock).not.toHaveBeenCalled();
  });

  it('rejects with 401 when the header is missing', async () => {
    const res = await POST(makeRequest());
    expect(res.status).toBe(401);
    expect(runAutomationsCronMock).not.toHaveBeenCalled();
  });

  it('rejects with 401 when the header does not match', async () => {
    const res = await POST(makeRequest({ 'x-cron-secret': 'wrong' }));
    expect(res.status).toBe(401);
    expect(runAutomationsCronMock).not.toHaveBeenCalled();
  });

  it('runs the cron and returns its result when the secret matches', async () => {
    runAutomationsCronMock.mockResolvedValue({ processed: 4 });
    const res = await POST(makeRequest({ 'x-cron-secret': 'test-secret' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ processed: 4 });
    expect(runAutomationsCronMock).toHaveBeenCalledTimes(1);
  });

  it('returns 500 (not a thrown exception) when the job itself fails', async () => {
    runAutomationsCronMock.mockRejectedValue(new Error('db unreachable'));
    const res = await POST(makeRequest({ 'x-cron-secret': 'test-secret' }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'db unreachable' });
  });
});
