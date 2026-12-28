import { describe, it, expect, beforeEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  membership: null as { business_id: string; role: string } | null,
  business: { plan: 'smart', status: 'active', trial_ends_at: null, plan_overrides: {} } as Record<string, unknown>,
  contactsCount: 0,
  teamCount: 0,
  broadcastsCount: 0,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({
            limit: () => ({ maybeSingle: async () => ({ data: state.membership, error: null }) }),
          }),
        }),
      }),
    }),
  }),
}));

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'businesses') {
        return { select: () => ({ eq: () => ({ single: async () => ({ data: state.business, error: null }) }) }) };
      }
      if (table === 'contacts') {
        return { select: () => ({ eq: async () => ({ count: state.contactsCount, error: null }) }) };
      }
      if (table === 'business_users') {
        return { select: () => ({ eq: async () => ({ count: state.teamCount, error: null }) }) };
      }
      if (table === 'broadcasts') {
        return { select: () => ({ eq: () => ({ gte: async () => ({ count: state.broadcastsCount, error: null }) }) }) };
      }
      return { select: () => ({ eq: async () => ({ data: null, error: null }) }) };
    },
  }),
}));

function reset() {
  state.user = null;
  state.membership = null;
  state.business = { plan: 'smart', status: 'active', trial_ends_at: null, plan_overrides: {} };
  state.contactsCount = 0;
  state.teamCount = 0;
  state.broadcastsCount = 0;
}

describe('GET /api/business/plan', () => {
  beforeEach(reset);

  it('403s a staff member', async () => {
    state.user = { id: 'staff-1' };
    state.membership = { business_id: 'biz-1', role: 'staff' };
    const { GET } = await import('./route');
    const res = await GET();
    expect(res.status).toBe(403);
  });

  it('returns the entitlement and usage meters for the owner (P0 Part D)', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.business = { plan: 'smart', status: 'active', trial_ends_at: null, plan_overrides: {} };
    state.contactsCount = 42;
    state.teamCount = 2;
    state.broadcastsCount = 3;
    const { GET } = await import('./route');
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.entitlement.plan).toBe('smart');
    expect(body.entitlement.contactsLimit).toBe(5000);
    expect(body.entitlement.staffLimit).toBe(1);
    expect(body.entitlement.features.auto_reply).toBe(true);
    expect(body.usage).toEqual({ contacts: 42, users: 2, broadcastsThisMonth: 3 });
  });

  it('allows a manager to view the plan (RBAC v2)', async () => {
    state.user = { id: 'manager-1' };
    state.membership = { business_id: 'biz-1', role: 'manager' };
    const { GET } = await import('./route');
    const res = await GET();
    expect(res.status).toBe(200);
  });

  it('merges plan_overrides.contacts_limit into the entitlement', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.business = { plan: 'broadcast', status: 'active', trial_ends_at: null, plan_overrides: { contacts_limit: 9999 } };
    const { GET } = await import('./route');
    const res = await GET();
    const body = await res.json();
    expect(body.entitlement.contactsLimit).toBe(9999);
  });
});
