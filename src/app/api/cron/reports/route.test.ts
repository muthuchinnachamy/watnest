import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const runReportsCronMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/reports/send-summary', () => ({ runReportsCron: runReportsCronMock }));
vi.mock('@/lib/admin/admin-client', () => ({ supabaseAdmin: () => ({}) }));

const { POST } = await import('./route');

function makeRequest(headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/api/cron/reports', { method: 'POST', headers });
}

const ORIGINAL_ENV = { ...process.env };

describe('POST /api/cron/reports', () => {
  beforeEach(() => {
    runReportsCronMock.mockReset();
    runReportsCronMock.mockResolvedValue({ ran: false });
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
    expect(runReportsCronMock).not.toHaveBeenCalled();
  });

  it('rejects with 401 when the header is missing', async () => {
    const res = await POST(makeRequest());
    expect(res.status).toBe(401);
    expect(runReportsCronMock).not.toHaveBeenCalled();
  });

  it('rejects with 401 when the header does not match', async () => {
    const res = await POST(makeRequest({ 'x-cron-secret': 'wrong' }));
    expect(res.status).toBe(401);
    expect(runReportsCronMock).not.toHaveBeenCalled();
  });

  it('runs the cron and returns its result when the secret matches', async () => {
    runReportsCronMock.mockResolvedValue({ ran: true, monthly: { sent: 1, skipped: 0, failed: 0 } });
    const res = await POST(makeRequest({ 'x-cron-secret': 'test-secret' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ran: true, monthly: { sent: 1, skipped: 0, failed: 0 } });
    expect(runReportsCronMock).toHaveBeenCalledTimes(1);
  });
});
