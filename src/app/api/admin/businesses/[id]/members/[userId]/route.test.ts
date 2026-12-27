import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  membershipExists: true,
  updateUserByIdError: null as { message: string } | null,
  profileUpdateError: null as { message: string } | null,
  updateUserByIdCalls: [] as Array<{ userId: string; payload: Record<string, unknown> }>,
  profileUpdateCalls: [] as Array<Record<string, unknown>>,
  insertCalls: [] as Array<Record<string, unknown>>,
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
    auth: {
      admin: {
        updateUserById: async (userId: string, payload: Record<string, unknown>) => {
          state.updateUserByIdCalls.push({ userId, payload });
          return { error: state.updateUserByIdError };
        },
      },
    },
    from: (table: string) => {
      if (table === 'business_users') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () =>
                  state.membershipExists ? { data: { id: 'bu-1' }, error: null } : { data: null, error: null },
              }),
            }),
          }),
        };
      }
      if (table === 'profiles') {
        return {
          update: (payload: Record<string, unknown>) => {
            state.profileUpdateCalls.push(payload);
            return { eq: async () => ({ error: state.profileUpdateError }) };
          },
        };
      }
      if (table === 'audit_log') {
        return {
          insert: (payload: Record<string, unknown>) => {
            state.insertCalls.push(payload);
            return Promise.resolve({ error: null });
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  }),
}));

function patchRequest(body: unknown) {
  return new Request('http://x', { method: 'PATCH', body: JSON.stringify(body) });
}

describe('PATCH /api/admin/businesses/[id]/members/[userId]', () => {
  const ORIGINAL = process.env.PLATFORM_ADMIN_EMAILS;

  beforeEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@watnest.tech';
    state.membershipExists = true;
    state.updateUserByIdError = null;
    state.profileUpdateError = null;
    state.updateUserByIdCalls = [];
    state.profileUpdateCalls = [];
    state.insertCalls = [];
  });

  afterEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL;
    state.user = null;
  });

  it('403s a non-admin', async () => {
    state.user = { id: 'owner-1', email: 'shop-owner@example.com' };
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({ fullName: 'New Name' }), {
      params: Promise.resolve({ id: 'biz-1', userId: 'user-1' }),
    });
    expect(res.status).toBe(403);
  });

  it('400s when neither fullName nor email is provided', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({}), { params: Promise.resolve({ id: 'biz-1', userId: 'user-1' }) });
    expect(res.status).toBe(400);
  });

  it('400s an invalid email', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({ email: 'not-an-email' }), {
      params: Promise.resolve({ id: 'biz-1', userId: 'user-1' }),
    });
    expect(res.status).toBe(400);
  });

  it("404s when the user isn't a member of this business", async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.membershipExists = false;
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({ fullName: 'New Name' }), {
      params: Promise.resolve({ id: 'biz-1', userId: 'user-1' }),
    });
    expect(res.status).toBe(404);
  });

  it('updates just the name without touching auth', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({ fullName: 'Ravi Kumar' }), {
      params: Promise.resolve({ id: 'biz-1', userId: 'user-1' }),
    });
    expect(res.status).toBe(200);
    expect(state.updateUserByIdCalls).toHaveLength(0);
    expect(state.profileUpdateCalls).toEqual([{ full_name: 'Ravi Kumar' }]);
    expect(state.insertCalls).toEqual([
      {
        admin_user_id: 'admin-1',
        admin_email: 'admin@watnest.tech',
        action: 'admin_updated_member',
        target_business_id: 'biz-1',
        metadata: { user_id: 'user-1', full_name: 'Ravi Kumar', email: null },
      },
    ]);
  });

  it('fixes the login email with email_confirm, lowercased, and updates the profile row to match', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({ email: 'Owner@Example.com' }), {
      params: Promise.resolve({ id: 'biz-1', userId: 'user-1' }),
    });
    expect(res.status).toBe(200);
    expect(state.updateUserByIdCalls).toEqual([
      { userId: 'user-1', payload: { email: 'owner@example.com', email_confirm: true } },
    ]);
    expect(state.profileUpdateCalls).toEqual([{ email: 'owner@example.com' }]);
  });

  it('500s when the auth email update fails, and never touches the profile row', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.updateUserByIdError = { message: 'email already in use' };
    const { PATCH } = await import('./route');
    const res = await PATCH(patchRequest({ email: 'owner@example.com' }), {
      params: Promise.resolve({ id: 'biz-1', userId: 'user-1' }),
    });
    expect(res.status).toBe(500);
    expect(state.profileUpdateCalls).toHaveLength(0);
  });
});
