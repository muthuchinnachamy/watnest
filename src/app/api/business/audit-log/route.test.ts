import { describe, it, expect, beforeEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  caller: null as { userId: string; businessId: string; email: string | null } | null,
  entries: [] as Record<string, unknown>[],
  queryError: null as { message: string } | null,
}));

vi.mock('@/lib/business/staff-access', () => ({
  requireOwnBusiness: async () => state.caller,
}));

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            gte: () => ({
              order: () => ({
                limit: async () => ({ data: state.entries, error: state.queryError }),
              }),
            }),
          }),
        }),
      }),
    }),
  }),
}));

const { GET } = await import('./route');

describe('GET /api/business/audit-log', () => {
  beforeEach(() => {
    state.caller = null;
    state.entries = [];
    state.queryError = null;
  });

  it('403s when not an owner', async () => {
    const res = await GET();
    expect(res.status).toBe(403);
  });

  it('returns the business entries', async () => {
    state.caller = { userId: 'u1', businessId: 'biz-1', email: 'owner@shop.test' };
    state.entries = [{ id: 'row-1', action: 'member_invited' }];
    const res = await GET();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.entries).toEqual([{ id: 'row-1', action: 'member_invited' }]);
  });

  it('500s on a query error', async () => {
    state.caller = { userId: 'u1', businessId: 'biz-1', email: 'owner@shop.test' };
    state.queryError = { message: 'db down' };
    const res = await GET();
    expect(res.status).toBe(500);
  });
});
