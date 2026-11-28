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
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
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
