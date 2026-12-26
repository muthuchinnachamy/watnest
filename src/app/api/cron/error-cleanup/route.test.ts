import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const cleanupOldAppErrorsMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/errors/cleanup', () => ({ cleanupOldAppErrors: cleanupOldAppErrorsMock }));
vi.mock('@/lib/admin/admin-client', () => ({ supabaseAdmin: () => ({}) }));

const { POST } = await import('./route');

function makeRequest(headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/api/cron/error-cleanup', { method: 'POST', headers });
}

const ORIGINAL_ENV = { ...process.env };

describe('POST /api/cron/error-cleanup', () => {
  beforeEach(() => {
    cleanupOldAppErrorsMock.mockReset();
    cleanupOldAppErrorsMock.mockResolvedValue({ deleted: 0 });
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
    expect(cleanupOldAppErrorsMock).not.toHaveBeenCalled();
  });

  it('rejects with 401 when the header does not match', async () => {
    const res = await POST(makeRequest({ 'x-cron-secret': 'wrong' }));
    expect(res.status).toBe(401);
    expect(cleanupOldAppErrorsMock).not.toHaveBeenCalled();
  });

  it('runs the sweep and returns its result when the secret matches', async () => {
    cleanupOldAppErrorsMock.mockResolvedValue({ deleted: 7 });
    const res = await POST(makeRequest({ 'x-cron-secret': 'test-secret' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: 7 });
  });

  it('500s when the cleanup throws', async () => {
    cleanupOldAppErrorsMock.mockRejectedValue(new Error('db down'));
    const res = await POST(makeRequest({ 'x-cron-secret': 'test-secret' }));
    expect(res.status).toBe(500);
  });
});
