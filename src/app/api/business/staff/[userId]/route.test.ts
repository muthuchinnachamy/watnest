import { describe, it, expect, beforeEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  membership: null as { business_id: string; role: string } | null,
  target: null as { user_id: string; role: 'owner' | 'manager' | 'staff' } | null,
  ownerCount: 1,
  updateCalls: [] as Array<Record<string, unknown>>,
  deleteCalls: [] as Array<{ table: string }>,
  inviteUpdateCalls: [] as Array<Record<string, unknown>>,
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
      if (table === 'business_users') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({ maybeSingle: async () => ({ data: state.target, error: null }) }),
              head: () => {},
            }),
          }),
          update: (payload: Record<string, unknown>) => {
            state.updateCalls.push(payload);
            return { eq: () => ({ eq: async () => ({ error: null }) }) };
          },
          delete: () => {
            state.deleteCalls.push({ table });
            return { eq: () => ({ eq: async () => ({ error: null }) }) };
          },
        };
      }
      if (table === 'business_invites') {
        return {
          update: (payload: Record<string, unknown>) => {
            state.inviteUpdateCalls.push(payload);
            return { eq: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }) };
          },
        };
      }
      return { select: () => ({ eq: async () => ({ data: null, error: null }) }) };
    },
  }),
}));

vi.mock('@/lib/business/roles', async () => {
  const actual = await vi.importActual<typeof import('@/lib/business/roles')>('@/lib/business/roles');
  return { ...actual, countOwners: async () => state.ownerCount };
});

function reset() {
  state.user = null;
  state.membership = null;
  state.target = null;
  state.ownerCount = 1;
  state.updateCalls = [];
  state.deleteCalls = [];
  state.inviteUpdateCalls = [];
}

function req(method: string, body?: unknown) {
  return new Request('http://x', { method, body: body !== undefined ? JSON.stringify(body) : undefined }) as never;
}

describe('PATCH /api/business/staff/[userId]', () => {
  beforeEach(reset);

  it('403s a staff member', async () => {
    state.user = { id: 'staff-1' };
    state.membership = { business_id: 'biz-1', role: 'staff' };
    const { PATCH } = await import('./route');
    const res = await PATCH(req('PATCH', { role: 'staff' }), { params: Promise.resolve({ userId: 'u-1' }) });
    expect(res.status).toBe(403);
  });

  it('400s an invalid role', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    const { PATCH } = await import('./route');
    const res = await PATCH(req('PATCH', { role: 'superadmin' }), { params: Promise.resolve({ userId: 'u-1' }) });
    expect(res.status).toBe(400);
  });

  it('403s a manager trying to promote a staff member to manager', async () => {
    state.user = { id: 'manager-1' };
    state.membership = { business_id: 'biz-1', role: 'manager' };
    state.target = { user_id: 'staff-1', role: 'staff' };
    const { PATCH } = await import('./route');
    const res = await PATCH(req('PATCH', { role: 'manager' }), { params: Promise.resolve({ userId: 'staff-1' }) });
    expect(res.status).toBe(403);
    expect(state.updateCalls).toHaveLength(0);
  });

  it("403s a manager trying to change an owner's role", async () => {
    state.user = { id: 'manager-1' };
    state.membership = { business_id: 'biz-1', role: 'manager' };
    state.target = { user_id: 'owner-1', role: 'owner' };
    const { PATCH } = await import('./route');
    const res = await PATCH(req('PATCH', { role: 'staff' }), { params: Promise.resolve({ userId: 'owner-1' }) });
    expect(res.status).toBe(403);
    expect(state.updateCalls).toHaveLength(0);
  });

  it('404s a target not in the roster', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.target = null;
    const { PATCH } = await import('./route');
    const res = await PATCH(req('PATCH', { role: 'staff' }), { params: Promise.resolve({ userId: 'u-1' }) });
    expect(res.status).toBe(404);
  });

  it('409s demoting the last remaining owner (P0 Part C)', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.target = { user_id: 'owner-1', role: 'owner' };
    state.ownerCount = 1;
    const { PATCH } = await import('./route');
    const res = await PATCH(req('PATCH', { role: 'staff' }), { params: Promise.resolve({ userId: 'owner-1' }) });
    expect(res.status).toBe(409);
    expect(state.updateCalls).toHaveLength(0);
  });

  it('allows demoting an owner when another owner remains', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.target = { user_id: 'owner-2', role: 'owner' };
    state.ownerCount = 2;
    const { PATCH } = await import('./route');
    const res = await PATCH(req('PATCH', { role: 'staff' }), { params: Promise.resolve({ userId: 'owner-2' }) });
    expect(res.status).toBe(200);
    expect(state.updateCalls).toEqual([{ role: 'staff' }]);
  });

  it('allows promoting a staff member to owner', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.target = { user_id: 'staff-1', role: 'staff' };
    const { PATCH } = await import('./route');
    const res = await PATCH(req('PATCH', { role: 'owner' }), { params: Promise.resolve({ userId: 'staff-1' }) });
    expect(res.status).toBe(200);
    expect(state.updateCalls).toEqual([{ role: 'owner' }]);
  });
});

describe('DELETE /api/business/staff/[userId]', () => {
  beforeEach(reset);

  it('403s a staff member', async () => {
    state.user = { id: 'staff-1' };
    state.membership = { business_id: 'biz-1', role: 'staff' };
    const { DELETE } = await import('./route');
    const res = await DELETE(req('DELETE'), { params: Promise.resolve({ userId: 'u-1' }) });
    expect(res.status).toBe(403);
  });

  it('403s a manager trying to remove another manager', async () => {
    state.user = { id: 'manager-1' };
    state.membership = { business_id: 'biz-1', role: 'manager' };
    state.target = { user_id: 'manager-2', role: 'manager' };
    const { DELETE } = await import('./route');
    const res = await DELETE(req('DELETE'), { params: Promise.resolve({ userId: 'manager-2' }) });
    expect(res.status).toBe(403);
    expect(state.deleteCalls).toHaveLength(0);
  });

  it('allows a manager to remove a staff member', async () => {
    state.user = { id: 'manager-1' };
    state.membership = { business_id: 'biz-1', role: 'manager' };
    state.target = { user_id: 'staff-1', role: 'staff' };
    const { DELETE } = await import('./route');
    const res = await DELETE(req('DELETE'), { params: Promise.resolve({ userId: 'staff-1' }) });
    expect(res.status).toBe(200);
    expect(state.deleteCalls).toHaveLength(1);
  });

  it('404s a target not in the roster', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.target = null;
    const { DELETE } = await import('./route');
    const res = await DELETE(req('DELETE'), { params: Promise.resolve({ userId: 'u-1' }) });
    expect(res.status).toBe(404);
  });

  it('409s removing the last remaining owner', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.target = { user_id: 'owner-1', role: 'owner' };
    state.ownerCount = 1;
    const { DELETE } = await import('./route');
    const res = await DELETE(req('DELETE'), { params: Promise.resolve({ userId: 'owner-1' }) });
    expect(res.status).toBe(409);
    expect(state.deleteCalls).toHaveLength(0);
  });

  it('removes a staff member, deletes the business_users row and marks any pending invite revoked', async () => {
    state.user = { id: 'owner-1' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    state.target = { user_id: 'staff-1', role: 'staff' };
    const { DELETE } = await import('./route');
    const res = await DELETE(req('DELETE'), { params: Promise.resolve({ userId: 'staff-1' }) });
    expect(res.status).toBe(200);
    expect(state.deleteCalls).toHaveLength(1);
    // The revoke update is unconditional client-side — its WHERE
    // status='pending' clause (server-side) is what makes it a no-op
    // for an already-accepted member, not a check made here.
    expect(state.inviteUpdateCalls).toEqual([{ status: 'revoked' }]);
  });
});
