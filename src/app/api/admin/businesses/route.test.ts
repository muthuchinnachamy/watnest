import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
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
    from: () => {
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      builder.select = chain;
      builder.order = chain;
      builder.eq = chain;
      builder.in = chain;
      builder.limit = chain;
      builder.maybeSingle = async () => ({ data: null, error: null });
      builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(resolve);
      return builder;
    },
  }),
}));

describe('GET /api/admin/businesses', () => {
  const ORIGINAL = process.env.PLATFORM_ADMIN_EMAILS;

  beforeEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@watnest.tech';
  });

  afterEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL;
    state.user = null;
  });

  it('403s an authenticated non-admin (e.g. a shop owner) — never leaks other businesses to them', async () => {
    state.user = { id: 'owner-1', email: 'shop-owner@example.com' };
    const { GET } = await import('./route');
    const res = await GET();
    expect(res.status).toBe(403);
  });

  it('403s an unauthenticated request', async () => {
    state.user = null;
    const { GET } = await import('./route');
    const res = await GET();
    expect(res.status).toBe(403);
  });

  it('allows a platform admin through', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const { GET } = await import('./route');
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.businesses).toEqual([]);
  });
});
