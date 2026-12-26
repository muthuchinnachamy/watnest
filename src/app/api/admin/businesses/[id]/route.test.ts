import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  currentPlan: 'starter' as string | null,
  updateCalls: [] as Array<Record<string, unknown>>,
  insertCalls: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user }, error: null }),
    },
  }),
}));

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { plan: state.currentPlan }, error: null }) }) }),
      update: (payload: Record<string, unknown>) => {
        state.updateCalls.push(payload);
        return { eq: async () => ({ error: null }) };
      },
      insert: (payload: Record<string, unknown>) => {
        state.insertCalls.push(payload);
        return Promise.resolve({ error: null });
      },
    }),
  }),
}));

describe('GET /api/admin/businesses/[id]', () => {
  const ORIGINAL = process.env.PLATFORM_ADMIN_EMAILS;

  beforeEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@watnest.tech';
  });

  afterEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL;
    state.user = null;
  });

  it("403s a business owner trying to view another business's detail/impersonate page", async () => {
    state.user = { id: 'owner-1', email: 'shop-owner@example.com' };
    const { GET } = await import('./route');
    const res = await GET(new Request('http://x'), { params: Promise.resolve({ id: 'some-other-business' }) });
    expect(res.status).toBe(403);
  });
});

function patchRequest(body: unknown) {
  return new Request('http://x', { method: 'PATCH', body: JSON.stringify(body) });
}

describe('PATCH /api/admin/businesses/[id]', () => {
  const ORIGINAL = process.env.PLATFORM_ADMIN_EMAILS;

  beforeEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@watnest.tech';
    state.currentPlan = 'starter';
    state.updateCalls = [];
    state.insertCalls = [];
  });

  afterEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL;
    state.user = null;
  });

  it('403s a non-admin', async () => {
    state.user = { id: 'owner-1', email: 'shop-owner@example.com' };
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({ plan: 'pro' }), { params: Promise.resolve({ id: 'biz-1' }) });
    expect(res.status).toBe(403);
    expect(state.updateCalls).toHaveLength(0);
  });

  it('400s an invalid plan value', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({ plan: 'enterprise' }), { params: Promise.resolve({ id: 'biz-1' }) });
    expect(res.status).toBe(400);
  });

  it('400s when neither owner_phone nor plan is provided', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({}), { params: Promise.resolve({ id: 'biz-1' }) });
    expect(res.status).toBe(400);
  });

  it('upgrades the plan and logs admin_updated_plan with from/to metadata', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.currentPlan = 'starter';
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({ plan: 'pro' }), { params: Promise.resolve({ id: 'biz-1' }) });
    expect(res.status).toBe(200);
    expect(state.updateCalls).toEqual([{ plan: 'pro' }]);
    expect(state.insertCalls).toEqual([
      { admin_user_id: 'admin-1', admin_email: 'admin@watnest.tech', action: 'admin_updated_plan', target_business_id: 'biz-1', metadata: { from: 'starter', to: 'pro' } },
    ]);
  });

  it('updates owner_phone and logs admin_updated_owner_phone', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({ owner_phone: '+919876543210' }), { params: Promise.resolve({ id: 'biz-1' }) });
    expect(res.status).toBe(200);
    expect(state.updateCalls).toEqual([{ owner_phone: '+919876543210' }]);
    expect(state.insertCalls).toEqual([
      { admin_user_id: 'admin-1', admin_email: 'admin@watnest.tech', action: 'admin_updated_owner_phone', target_business_id: 'biz-1', metadata: {} },
    ]);
  });
});
