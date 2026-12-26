import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
  }),
}));
vi.mock('@/lib/admin/admin-client', () => ({ supabaseAdmin: () => ({}) }));

const getWhatsAppClientMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/whatsapp/account-resolver', () => ({ getWhatsAppClient: getWhatsAppClientMock }));

const getPhoneNumberStatusMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/whatsapp/meta-api', () => ({ getPhoneNumberStatus: getPhoneNumberStatusMock }));

const { POST } = await import('./route');

function params(id = 'biz-1') {
  return { params: Promise.resolve({ id }) };
}

describe('POST /api/admin/businesses/[id]/debug/health-check', () => {
  const ORIGINAL = process.env.PLATFORM_ADMIN_EMAILS;

  beforeEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@watnest.tech';
    state.user = null;
    getWhatsAppClientMock.mockReset();
    getPhoneNumberStatusMock.mockReset();
  });
  afterEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL;
  });

  it('403s a non-admin', async () => {
    state.user = { id: 'u1', email: 'owner@shop.test' };
    const res = await POST(new Request('http://localhost', { method: 'POST' }) as never, params());
    expect(res.status).toBe(403);
    expect(getWhatsAppClientMock).not.toHaveBeenCalled();
  });

  it('returns the status without ever including the token', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    getWhatsAppClientMock.mockResolvedValue({ phoneNumberId: '123', wabaId: 'waba-1', token: 'secret-token' });
    getPhoneNumberStatusMock.mockResolvedValue({ status: 'CONNECTED', quality_rating: 'GREEN' });
    const res = await POST(new Request('http://localhost', { method: 'POST' }) as never, params());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toEqual({ status: 'CONNECTED', quality_rating: 'GREEN' });
    expect(JSON.stringify(body)).not.toContain('secret-token');
  });

  it('502s when the Graph call fails', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    getWhatsAppClientMock.mockRejectedValue(new Error('no account on file'));
    const res = await POST(new Request('http://localhost', { method: 'POST' }) as never, params());
    expect(res.status).toBe(502);
  });
});
