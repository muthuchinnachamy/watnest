import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  currentPlan: 'starter' as string | null,
  currentStatus: 'active' as string | null,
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
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { plan: state.currentPlan, status: state.currentStatus }, error: null }),
        }),
      }),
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
    state.currentStatus = 'active';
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

  it('400s a suspend with no reason', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({ status: 'suspended' }), { params: Promise.resolve({ id: 'biz-1' }) });
    expect(res.status).toBe(400);
    expect(state.updateCalls).toHaveLength(0);
  });

  it('400s an archive with no reason', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({ status: 'archived' }), { params: Promise.resolve({ id: 'biz-1' }) });
    expect(res.status).toBe(400);
  });

  it('suspends a business, writes suspended_reason/suspended_at, and logs business_suspended (P0 Part B)', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.currentStatus = 'active';
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({ status: 'suspended', reason: 'Non-payment' }), {
      params: Promise.resolve({ id: 'biz-1' }),
    });
    expect(res.status).toBe(200);
    expect(state.updateCalls).toHaveLength(1);
    const update = state.updateCalls[0];
    expect(update.status).toBe('suspended');
    expect(update.suspended_reason).toBe('Non-payment');
    expect(typeof update.suspended_at).toBe('string');
    expect(state.insertCalls).toContainEqual({
      admin_user_id: 'admin-1',
      admin_email: 'admin@watnest.tech',
      action: 'business_suspended',
      target_business_id: 'biz-1',
      metadata: { from: 'active', to: 'suspended', reason: 'Non-payment' },
    });
  });

  it('archives a business, writes archived_at, and logs business_archived', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.currentStatus = 'suspended';
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({ status: 'archived', reason: 'Churned' }), {
      params: Promise.resolve({ id: 'biz-1' }),
    });
    expect(res.status).toBe(200);
    const update = state.updateCalls[0];
    expect(update.status).toBe('archived');
    expect(update.suspended_reason).toBe('Churned');
    expect(typeof update.archived_at).toBe('string');
    expect(state.insertCalls).toContainEqual({
      admin_user_id: 'admin-1',
      admin_email: 'admin@watnest.tech',
      action: 'business_archived',
      target_business_id: 'biz-1',
      metadata: { from: 'suspended', to: 'archived', reason: 'Churned' },
    });
  });

  it('reactivates a business without a reason, clears suspended/archived columns, and logs business_reactivated', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.currentStatus = 'suspended';
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({ status: 'active' }), { params: Promise.resolve({ id: 'biz-1' }) });
    expect(res.status).toBe(200);
    expect(state.updateCalls).toEqual([
      { status: 'active', suspended_reason: null, suspended_at: null, archived_at: null },
    ]);
    expect(state.insertCalls).toContainEqual({
      admin_user_id: 'admin-1',
      admin_email: 'admin@watnest.tech',
      action: 'business_reactivated',
      target_business_id: 'biz-1',
      metadata: { from: 'suspended', to: 'active', reason: null },
    });
  });

  it('updates notes and logs admin_updated_notes', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({ notes: 'Called owner, resolving payment issue' }), {
      params: Promise.resolve({ id: 'biz-1' }),
    });
    expect(res.status).toBe(200);
    expect(state.updateCalls).toEqual([{ notes: 'Called owner, resolving payment issue' }]);
    expect(state.insertCalls).toEqual([
      { admin_user_id: 'admin-1', admin_email: 'admin@watnest.tech', action: 'admin_updated_notes', target_business_id: 'biz-1', metadata: {} },
    ]);
  });
});
