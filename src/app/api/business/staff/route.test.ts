import { describe, it, expect, beforeEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  membership: null as { business_id: string; role: string } | null,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user }, error: null }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: state.membership, error: null }),
          }),
        }),
      }),
    }),
  }),
}));

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({}),
}));

describe('POST /api/business/staff', () => {
  beforeEach(() => {
    state.user = null;
    state.membership = null;
  });

  it('403s an unauthenticated request', async () => {
    const { POST } = await import('./route');
    const res = await POST(
      new Request('http://x', { method: 'POST', body: JSON.stringify({ email: 'a@b.com', fullName: 'A' }) }) as never,
    );
    expect(res.status).toBe(403);
  });

  it('403s a staff member trying to invite another staff member', async () => {
    state.user = { id: 'staff-1' };
    state.membership = null; // the owner-role lookup finds no row for a staff caller
    const { POST } = await import('./route');
    const res = await POST(
      new Request('http://x', { method: 'POST', body: JSON.stringify({ email: 'a@b.com', fullName: 'A' }) }) as never,
    );
    expect(res.status).toBe(403);
  });

  it('400s invalid input for an owner caller', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    const { POST } = await import('./route');
    const res = await POST(
      new Request('http://x', { method: 'POST', body: JSON.stringify({ email: 'not-an-email', fullName: '' }) }) as never,
    );
    expect(res.status).toBe(400);
  });
});
