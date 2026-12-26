import { describe, it, expect, beforeEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  membership: null as { business_id: string; role: string } | null,
  row: null as Record<string, unknown> | null,
  filters: {} as Record<string, unknown>,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.membership, error: null }) }) }) }),
    }),
  }),
}));

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => {
      const builder: Record<string, unknown> = {};
      const chain = (col?: string, val?: unknown) => {
        if (col) state.filters[col] = val;
        return builder;
      };
      builder.select = () => builder;
      builder.eq = chain;
      builder.in = chain;
      builder.gte = chain;
      builder.order = () => builder;
      builder.limit = () => builder;
      builder.maybeSingle = async () => ({ data: state.row, error: null });
      return builder;
    },
  }),
}));

const { GET } = await import('./route');

describe('GET /api/business/errors', () => {
  beforeEach(() => {
    state.user = null;
    state.membership = null;
    state.row = null;
    state.filters = {};
  });

  it('403s a non-owner', async () => {
    state.user = { id: 'staff-1' };
    const res = await GET();
    expect(res.status).toBe(403);
  });

  it('returns null when there is no recent actionable error', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ error: null });
  });

  it('returns the most recent actionable error scoped to the caller’s own business', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.row = { id: 'e1', code: 'template_rejected', message: 'rejected', occurred_at: '2026-01-01T00:00:00Z' };
    const res = await GET();
    expect(await res.json()).toEqual({ error: state.row });
    expect(state.filters.business_id).toBe('biz-1');
  });
});
