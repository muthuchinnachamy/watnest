import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  businessExists: true,
  businessName: 'Chennai Silks',
  roster: [{ user_id: 'owner-1' }, { user_id: 'staff-1' }] as Array<{ user_id: string }>,
  // How many OTHER businesses (besides the one being deleted) each
  // user belongs to — 0 means they'd be orphaned by this delete.
  otherMembershipCount: {} as Record<string, number>,
  deleteError: null as { message: string } | null,
  insertCalls: [] as Array<Record<string, unknown>>,
  deletedBusinessIds: [] as string[],
  deletedUserIds: [] as string[],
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
        deleteUser: async (uid: string) => {
          state.deletedUserIds.push(uid);
          return { error: null };
        },
      },
    },
    from: (table: string) => {
      if (table === 'businesses') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () =>
                state.businessExists
                  ? { data: { id: 'biz-1', name: state.businessName }, error: null }
                  : { data: null, error: null },
            }),
          }),
          delete: () => ({
            eq: async (_col: string, id: string) => {
              state.deletedBusinessIds.push(id);
              return { error: state.deleteError };
            },
          }),
        };
      }
      if (table === 'business_users') {
        return {
          select: (cols: string) => {
            if (cols === 'user_id') {
              return { eq: async () => ({ data: state.roster, error: null }) };
            }
            return {
              eq: (_col: string, uid: string) => ({
                neq: async () => ({ count: state.otherMembershipCount[uid] ?? 0, error: null }),
              }),
            };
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

function deleteRequest(body: unknown) {
  return new Request('http://x', { method: 'DELETE', body: JSON.stringify(body) });
}

describe('DELETE /api/admin/businesses/[id]', () => {
  const ORIGINAL = process.env.PLATFORM_ADMIN_EMAILS;

  beforeEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@watnest.tech';
    state.businessExists = true;
    state.businessName = 'Chennai Silks';
    state.roster = [{ user_id: 'owner-1' }, { user_id: 'staff-1' }];
    state.otherMembershipCount = {};
    state.deleteError = null;
    state.insertCalls = [];
    state.deletedBusinessIds = [];
    state.deletedUserIds = [];
  });

  afterEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL;
    state.user = null;
  });

  it('403s a non-admin', async () => {
    state.user = { id: 'owner-1', email: 'shop-owner@example.com' };
    const { DELETE } = await import('./route');
    const res = await DELETE(deleteRequest({ confirmName: 'Chennai Silks' }), { params: Promise.resolve({ id: 'biz-1' }) });
    expect(res.status).toBe(403);
    expect(state.deletedBusinessIds).toHaveLength(0);
  });

  it('404s when the business does not exist', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.businessExists = false;
    const { DELETE } = await import('./route');
    const res = await DELETE(deleteRequest({ confirmName: 'Chennai Silks' }), { params: Promise.resolve({ id: 'biz-1' }) });
    expect(res.status).toBe(404);
  });

  it("400s when confirmName doesn't match, and deletes nothing", async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const { DELETE } = await import('./route');
    const res = await DELETE(deleteRequest({ confirmName: 'Wrong Name' }), { params: Promise.resolve({ id: 'biz-1' }) });
    expect(res.status).toBe(400);
    expect(state.deletedBusinessIds).toHaveLength(0);
    expect(state.deletedUserIds).toHaveLength(0);
    expect(state.insertCalls).toHaveLength(0);
  });

  it('400s when confirmName is missing', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const { DELETE } = await import('./route');
    const res = await DELETE(deleteRequest({}), { params: Promise.resolve({ id: 'biz-1' }) });
    expect(res.status).toBe(400);
  });

  it('deletes the business, logs business_deleted before deleting, and removes only orphaned members’ auth accounts', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    // owner-1 has no other business (orphaned, gets deleted);
    // staff-1 is also on another business (kept).
    state.otherMembershipCount = { 'owner-1': 0, 'staff-1': 1 };
    const { DELETE } = await import('./route');
    const res = await DELETE(deleteRequest({ confirmName: 'Chennai Silks' }), { params: Promise.resolve({ id: 'biz-1' }) });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ success: true, deletedOwnerUserIds: ['owner-1'] });
    expect(state.deletedBusinessIds).toEqual(['biz-1']);
    expect(state.deletedUserIds).toEqual(['owner-1']);
    expect(state.insertCalls).toEqual([
      {
        admin_user_id: 'admin-1',
        admin_email: 'admin@watnest.tech',
        action: 'business_deleted',
        target_business_id: 'biz-1',
        metadata: { name: 'Chennai Silks', member_count: 2, deleted_owner_user_ids: ['owner-1'] },
      },
    ]);
  });

  it('500s and deletes no auth accounts when the business delete itself fails', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.otherMembershipCount = { 'owner-1': 0, 'staff-1': 1 };
    state.deleteError = { message: 'db error' };
    const { DELETE } = await import('./route');
    const res = await DELETE(deleteRequest({ confirmName: 'Chennai Silks' }), { params: Promise.resolve({ id: 'biz-1' }) });
    expect(res.status).toBe(500);
    expect(state.deletedUserIds).toHaveLength(0);
  });
});
