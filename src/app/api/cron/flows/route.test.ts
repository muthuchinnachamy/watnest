import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const runFlowsCronMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/flows/cron', () => ({ runFlowsCron: runFlowsCronMock }));

const { POST } = await import('./route');

function makeRequest(headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/api/cron/flows', { method: 'POST', headers });
}

const ORIGINAL_ENV = { ...process.env };

describe('POST /api/cron/flows', () => {
  beforeEach(() => {
    runFlowsCronMock.mockReset();
    runFlowsCronMock.mockResolvedValue({ swept: 0 });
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
    expect(runFlowsCronMock).not.toHaveBeenCalled();
  });

  it('rejects with 401 when the header is missing', async () => {
    const res = await POST(makeRequest());
    expect(res.status).toBe(401);
    expect(runFlowsCronMock).not.toHaveBeenCalled();
  });

  it('rejects with 401 when the header does not match', async () => {
    const res = await POST(makeRequest({ 'x-cron-secret': 'wrong' }));
    expect(res.status).toBe(401);
    expect(runFlowsCronMock).not.toHaveBeenCalled();
  });

  it('runs the sweep and returns its result when the secret matches', async () => {
    runFlowsCronMock.mockResolvedValue({ swept: 2 });
    const res = await POST(makeRequest({ 'x-cron-secret': 'test-secret' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ swept: 2 });
    expect(runFlowsCronMock).toHaveBeenCalledTimes(1);
  });
});
