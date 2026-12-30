import { describe, it, expect, beforeEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  result: { packAppliedAt: null, firstBroadcastAt: null, setupHours: null } as Record<string, unknown>,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
  }),
}));

vi.mock('@/lib/admin/platform-admin', () => ({
  isPlatformAdminEmail: (email?: string | null) => email === 'admin@watnest.tech',
}));

vi.mock('@/lib/admin/admin-client', () => ({ supabaseAdmin: () => ({}) }));

vi.mock('@/lib/packs/setup-time', () => ({
  computeSetupTime: async () => state.result,
}));

const { GET } = await import('./route');

function call(businessId = 'biz-1') {
  return GET({} as Request, { params: Promise.resolve({ id: businessId }) });
}

describe('GET /api/admin/businesses/[id]/setup-time', () => {
  beforeEach(() => {
    state.user = null;
    state.result = { packAppliedAt: null, firstBroadcastAt: null, setupHours: null };
  });

  it('403s a non-admin', async () => {
    state.user = { id: 'u1', email: 'owner@client.com' };
    expect((await call()).status).toBe(403);
  });

  it('403s when signed out', async () => {
    expect((await call()).status).toBe(403);
  });

  it('returns the computed setup time for a platform admin', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.result = { packAppliedAt: '2026-01-01T00:00:00Z', firstBroadcastAt: '2026-01-02T12:00:00Z', setupHours: 36 };
    const body = await (await call()).json();
    expect(body).toEqual(state.result);
  });
});
