import { describe, it, expect, beforeEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  membership: null as { business_id: string; role: string } | null,
  business: { plan: 'starter', status: 'active', trial_ends_at: null } as {
    plan: string
    status: string
    trial_ends_at: string | null
  },
  staffCount: 0,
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

// Supports the two admin-client calls the route makes after the owner
// check passes: businesses.select(...).eq('id',...).single() for the
// plan context, and business_users.select(...,{count}).eq().eq() for
// the current staff headcount (M1-5 seat-limit gating).
vi.mock('@/lib/business/invite', () => ({
  inviteBusinessMember: vi.fn(async () => ({ user_id: 'new-staff-1', invited: true })),
}));

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'businesses') {
        return { select: () => ({ eq: () => ({ single: async () => ({ data: state.business, error: null }) }) }) }
      }
      if (table === 'business_users') {
        return {
          select: () => ({
            eq: () => ({ eq: async () => ({ count: state.staffCount, error: null }) }),
          }),
        }
      }
      return { select: () => ({ eq: async () => ({ data: null, error: null }) }) }
    },
  }),
}));

describe('POST /api/business/staff', () => {
  beforeEach(() => {
    state.user = null;
    state.membership = null;
    state.business = { plan: 'starter', status: 'active', trial_ends_at: null };
    state.staffCount = 0;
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

  it('403s once the plan staff-seat limit is reached (M1-5)', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.business = { plan: 'starter', status: 'active', trial_ends_at: null };
    state.staffCount = 1; // starter allows owner + 1 staff — already at the cap
    const { POST } = await import('./route');
    const res = await POST(
      new Request('http://x', { method: 'POST', body: JSON.stringify({ email: 'a@b.com', fullName: 'A' }) }) as never,
    );
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toMatch(/upgrade/i);
  });

  it('403s an invite for a suspended business, even under the seat limit (P0 Part B)', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.business = { plan: 'pro', status: 'suspended', trial_ends_at: null };
    const { POST } = await import('./route');
    const res = await POST(
      new Request('http://x', { method: 'POST', body: JSON.stringify({ email: 'a@b.com', fullName: 'A' }) }) as never,
    );
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toMatch(/suspended/i);
  });

  it('allows the invite to proceed under the seat limit during an active trial', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    // Starter plan, but trialing — M1-5's "every growth feature enabled
    // during trial" bumps the seat limit from 1 to 2, so a 2nd staff
    // invite (which a non-trialing starter plan would reject) succeeds.
    state.business = { plan: 'starter', status: 'trial', trial_ends_at: null };
    state.staffCount = 1;
    const { POST } = await import('./route');
    const res = await POST({
      json: async () => ({ email: 'a@b.com', fullName: 'A' }),
      nextUrl: new URL('http://x'),
    } as never);
    expect(res.status).toBe(201);
  });
});
