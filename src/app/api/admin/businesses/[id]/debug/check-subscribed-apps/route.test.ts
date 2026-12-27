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

const getSubscribedAppsMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/whatsapp/meta-api', () => ({ getSubscribedApps: getSubscribedAppsMock }));

const { POST } = await import('./route');

function params(id = 'biz-1') {
  return { params: Promise.resolve({ id }) };
}

describe('POST /api/admin/businesses/[id]/debug/check-subscribed-apps', () => {
  const ORIGINAL_ADMIN = process.env.PLATFORM_ADMIN_EMAILS;
  const ORIGINAL_APP_ID = process.env.META_APP_ID;

  beforeEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@watnest.tech';
    process.env.META_APP_ID = 'our-app-id';
    state.user = null;
    getWhatsAppClientMock.mockReset();
    getSubscribedAppsMock.mockReset();
  });
  afterEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL_ADMIN;
    process.env.META_APP_ID = ORIGINAL_APP_ID;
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
    expect(getSubscribedAppsMock).not.toHaveBeenCalled();
  });

  it('no warning when only our app is subscribed', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    getWhatsAppClientMock.mockResolvedValue({ phoneNumberId: '123', wabaId: 'waba-1', token: 'secret' });
    getSubscribedAppsMock.mockResolvedValue([
      { whatsapp_business_api_data: { id: 'our-app-id', name: 'Watnest' } },
    ]);
    const res = await POST(new Request('http://localhost', { method: 'POST' }) as never, params());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.warning).toBeNull();
    expect(body.apps).toEqual([{ id: 'our-app-id', name: 'Watnest' }]);
  });

  it('warns when a different app is subscribed', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    getWhatsAppClientMock.mockResolvedValue({ phoneNumberId: '123', wabaId: 'waba-1', token: 'secret' });
    getSubscribedAppsMock.mockResolvedValue([
      { whatsapp_business_api_data: { id: 'legacy-app-id', name: 'WACRM dev' } },
    ]);
    const res = await POST(new Request('http://localhost', { method: 'POST' }) as never, params());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.warning).toMatch(/other than ours/);
  });

  it('warns when no app is subscribed', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    getWhatsAppClientMock.mockResolvedValue({ phoneNumberId: '123', wabaId: 'waba-1', token: 'secret' });
    getSubscribedAppsMock.mockResolvedValue([]);
    const res = await POST(new Request('http://localhost', { method: 'POST' }) as never, params());
    const body = await res.json();
    expect(body.warning).toMatch(/No app is subscribed/);
  });

  it('502s when the Graph call fails', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    getWhatsAppClientMock.mockResolvedValue({ phoneNumberId: '123', wabaId: 'waba-1', token: 't' });
    getSubscribedAppsMock.mockRejectedValue(new Error('rate limited'));
    const res = await POST(new Request('http://localhost', { method: 'POST' }) as never, params());
    expect(res.status).toBe(502);
  });
});
