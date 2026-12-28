import { describe, it, expect, beforeEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  membership: null as { business_id: string; role: string } | null,
  pendingInvite: null as { id: string; email: string; full_name: string } | null,
  inviteCalls: [] as Array<{ email: string }>,
  inviteError: null as string | null,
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
      if (table === 'business_invites') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  order: () => ({
                    limit: () => ({ maybeSingle: async () => ({ data: state.pendingInvite, error: null }) }),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      return { select: () => ({ eq: async () => ({ data: null, error: null }) }) };
    },
    auth: {
      admin: {
        inviteUserByEmail: async (email: string) => {
          state.inviteCalls.push({ email });
          return state.inviteError ? { data: null, error: { message: state.inviteError } } : { data: {}, error: null };
        },
      },
    },
  }),
}));

function reset() {
  state.user = null;
  state.membership = null;
  state.pendingInvite = null;
  state.inviteCalls = [];
  state.inviteError = null;
}

describe('POST /api/business/staff/[userId]/resend', () => {
  beforeEach(reset);

  it('403s a staff member', async () => {
    state.user = { id: 'staff-1' };
    state.membership = { business_id: 'biz-1', role: 'staff' };
    const { POST } = await import('./route');
    const res = await POST({ nextUrl: new URL('http://x') } as never, { params: Promise.resolve({ userId: 'u-1' }) });
    expect(res.status).toBe(403);
  });

  it('allows a manager to resend an invite', async () => {
    state.user = { id: 'manager-1' };
    state.membership = { business_id: 'biz-1', role: 'manager' };
    state.pendingInvite = { id: 'inv-1', email: 'staff@example.com', full_name: 'Staff One' };
    const { POST } = await import('./route');
    const res = await POST({ nextUrl: new URL('http://x') } as never, { params: Promise.resolve({ userId: 'staff-1' }) });
    expect(res.status).toBe(200);
  });

  it('404s when there is no pending invite for this member', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.pendingInvite = null;
    const { POST } = await import('./route');
    const res = await POST({ nextUrl: new URL('http://x') } as never, { params: Promise.resolve({ userId: 'staff-1' }) });
    expect(res.status).toBe(404);
    expect(state.inviteCalls).toHaveLength(0);
  });

  it('re-sends the invite email for a pending member (P0 Part C)', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.pendingInvite = { id: 'inv-1', email: 'staff@example.com', full_name: 'Staff One' };
    const { POST } = await import('./route');
    const res = await POST({ nextUrl: new URL('http://x') } as never, { params: Promise.resolve({ userId: 'staff-1' }) });
    expect(res.status).toBe(200);
    expect(state.inviteCalls).toEqual([{ email: 'staff@example.com' }]);
  });

  it('500s when the resend itself fails', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.pendingInvite = { id: 'inv-1', email: 'staff@example.com', full_name: 'Staff One' };
    state.inviteError = 'boom';
    const { POST } = await import('./route');
    const res = await POST({ nextUrl: new URL('http://x') } as never, { params: Promise.resolve({ userId: 'staff-1' }) });
    expect(res.status).toBe(500);
  });
});
