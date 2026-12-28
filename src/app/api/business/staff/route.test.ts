import { describe, it, expect, beforeEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  membership: null as { business_id: string; role: string } | null,
  business: { plan: 'smart', status: 'active', trial_ends_at: null } as {
    plan: string
    status: string
    trial_ends_at: string | null
  },
  staffCount: 0,
  roster: [] as Array<{ user_id: string; role: string; created_at: string }>,
  profiles: [] as Array<{ user_id: string; full_name: string; email: string }>,
  invites: [] as Array<{ invited_user_id: string; status: string; created_at: string }>,
  existingProfile: null as { user_id: string } | null,
  elsewhereBusinessId: null as string | null,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user }, error: null }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({
            limit: () => ({
              maybeSingle: async () => ({ data: state.membership, error: null }),
            }),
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

/** Thenable + chainable — supports both the GET roster's single
 *  `.eq()` (awaited directly) and POST's seat-count `.eq().eq()`
 *  (count query) against the same `business_users` table. */
function businessUsersEqChain() {
  return {
    eq: async () => ({ count: state.staffCount, error: null }),
    // Serves two different real queries: POST's seat-count
    // `.eq('business_id',x).neq('role','owner')` (awaited directly —
    // the `then` below) and the "elsewhere" check's
    // `.eq('user_id',x).neq('business_id',y).maybeSingle()`.
    neq: () => ({
      maybeSingle: async () => ({
        data: state.elsewhereBusinessId ? { business_id: state.elsewhereBusinessId } : null,
        error: null,
      }),
      then: (resolve: (v: { count: number; error: null }) => void) =>
        resolve({ count: state.staffCount, error: null }),
    }),
    then: (resolve: (v: { data: typeof state.roster; error: null }) => void) =>
      resolve({ data: state.roster, error: null }),
  };
}

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'businesses') {
        return { select: () => ({ eq: () => ({ single: async () => ({ data: state.business, error: null }) }) }) }
      }
      if (table === 'business_users') {
        return {
          select: () => ({
            eq: () => businessUsersEqChain(),
          }),
        }
      }
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: state.existingProfile, error: null }) }),
            in: async () => ({ data: state.profiles, error: null }),
          }),
        }
      }
      if (table === 'business_invites') {
        return {
          select: () => ({
            eq: () => ({
              in: () => ({ order: async () => ({ data: state.invites, error: null }) }),
            }),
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
    state.business = { plan: 'smart', status: 'active', trial_ends_at: null };
    state.staffCount = 0;
    state.roster = [];
    state.profiles = [];
    state.invites = [];
    state.existingProfile = null;
    state.elsewhereBusinessId = null;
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
    state.membership = { business_id: 'biz-1', role: 'staff' };
    const { POST } = await import('./route');
    const res = await POST(
      new Request('http://x', { method: 'POST', body: JSON.stringify({ email: 'a@b.com', fullName: 'A' }) }) as never,
    );
    expect(res.status).toBe(403);
  });

  it('allows a manager to invite a staff member', async () => {
    state.user = { id: 'manager-1' };
    state.membership = { business_id: 'biz-1', role: 'manager' };
    const { POST } = await import('./route');
    const res = await POST({
      json: async () => ({ email: 'a@b.com', fullName: 'A', role: 'staff' }),
      nextUrl: new URL('http://x'),
    } as never);
    expect(res.status).toBe(201);
  });

  it("403s a manager trying to invite another manager", async () => {
    state.user = { id: 'manager-1' };
    state.membership = { business_id: 'biz-1', role: 'manager' };
    const { POST } = await import('./route');
    const res = await POST({
      json: async () => ({ email: 'a@b.com', fullName: 'A', role: 'manager' }),
      nextUrl: new URL('http://x'),
    } as never);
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
    state.business = { plan: 'smart', status: 'active', trial_ends_at: null };
    state.staffCount = 1; // smart allows owner + 1 staff — already at the cap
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
    // Smart plan, but trialing — Part D's trial bump to 'business' tier
    // raises the seat limit from 1 to 4, so a 2nd staff invite (which a
    // non-trialing smart plan would reject) succeeds.
    state.business = { plan: 'smart', status: 'trial', trial_ends_at: null };
    state.staffCount = 1;
    const { POST } = await import('./route');
    const res = await POST({
      json: async () => ({ email: 'a@b.com', fullName: 'A' }),
      nextUrl: new URL('http://x'),
    } as never);
    expect(res.status).toBe(201);
  });

  it('409s inviting an email already seated at another business (P0 Part C)', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.existingProfile = { user_id: 'user-5' };
    state.elsewhereBusinessId = 'biz-2';
    const { POST } = await import('./route');
    const res = await POST({
      json: async () => ({ email: 'taken@example.com', fullName: 'A' }),
      nextUrl: new URL('http://x'),
    } as never);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toMatch(/already part of another business/i);
  });

  it('allows inviting an email that belongs to no other business', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.existingProfile = { user_id: 'user-5' };
    state.elsewhereBusinessId = null;
    const { POST } = await import('./route');
    const res = await POST({
      json: async () => ({ email: 'a@b.com', fullName: 'A' }),
      nextUrl: new URL('http://x'),
    } as never);
    expect(res.status).toBe(201);
  });
});

describe('GET /api/business/staff', () => {
  beforeEach(() => {
    state.user = null;
    state.membership = null;
    state.business = { plan: 'smart', status: 'active', trial_ends_at: null };
    state.staffCount = 0;
    state.roster = [];
    state.profiles = [];
    state.invites = [];
    state.existingProfile = null;
    state.elsewhereBusinessId = null;
  });

  it('403s a staff member', async () => {
    state.user = { id: 'staff-1' };
    state.membership = { business_id: 'biz-1', role: 'staff' };
    const { GET } = await import('./route');
    const res = await GET();
    expect(res.status).toBe(403);
  });

  it('surfaces invite_status per member — pending vs accepted (P0 Part C)', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.roster = [
      { user_id: 'owner-1', role: 'owner', created_at: '2026-01-01' },
      { user_id: 'staff-1', role: 'staff', created_at: '2026-01-02' },
    ];
    state.invites = [{ invited_user_id: 'staff-1', status: 'pending', created_at: '2026-01-02' }];
    const { GET } = await import('./route');
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.members.find((m: { user_id: string }) => m.user_id === 'owner-1').invite_status).toBeNull();
    expect(body.members.find((m: { user_id: string }) => m.user_id === 'staff-1').invite_status).toBe('pending');
  });
});
