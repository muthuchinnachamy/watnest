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

const subscribeAppMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/whatsapp/meta-api', () => ({ subscribeApp: subscribeAppMock }));

const { POST } = await import('./route');

function params(id = 'biz-1') {
  return { params: Promise.resolve({ id }) };
}

describe('POST /api/admin/businesses/[id]/debug/resubscribe', () => {
  const ORIGINAL = process.env.PLATFORM_ADMIN_EMAILS;

  beforeEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@watnest.tech';
    state.user = null;
    getWhatsAppClientMock.mockReset();
    subscribeAppMock.mockReset();
  });
  afterEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL;
  });

  it('403s a non-admin', async () => {
    state.user = { id: 'u1', email: 'owner@shop.test' };
    const res = await POST(new Request('http://localhost', { method: 'POST' }) as never, params());
    expect(res.status).toBe(403);
  });

  it('400s when the account has no waba_id', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    getWhatsAppClientMock.mockResolvedValue({ phoneNumberId: '123', wabaId: null, token: 't' });
    const res = await POST(new Request('http://localhost', { method: 'POST' }) as never, params());
    expect(res.status).toBe(400);
    expect(subscribeAppMock).not.toHaveBeenCalled();
  });

  it('re-subscribes and returns ok', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    getWhatsAppClientMock.mockResolvedValue({ phoneNumberId: '123', wabaId: 'waba-1', token: 'secret' });
    subscribeAppMock.mockResolvedValue(undefined);
    const res = await POST(new Request('http://localhost', { method: 'POST' }) as never, params());
    expect(res.status).toBe(200);
    expect(subscribeAppMock).toHaveBeenCalledWith({ wabaId: 'waba-1', accessToken: 'secret' });
  });

  it('502s when the Graph call fails', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    getWhatsAppClientMock.mockResolvedValue({ phoneNumberId: '123', wabaId: 'waba-1', token: 't' });
    subscribeAppMock.mockRejectedValue(new Error('rate limited'));
    const res = await POST(new Request('http://localhost', { method: 'POST' }) as never, params());
    expect(res.status).toBe(502);
  });
});
