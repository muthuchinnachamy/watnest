import { describe, it, expect, beforeEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  membership: null as { business_id: string; role: string } | null,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.membership, error: null }) }) }),
    }),
  }),
}));

vi.mock('@/lib/admin/admin-client', () => ({ supabaseAdmin: () => ({}) }));

const writeAuditLogMock = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/lib/audit/log', () => ({ writeAuditLog: writeAuditLogMock }));

const { POST } = await import('./route');

describe('POST /api/auth/log-login', () => {
  beforeEach(() => {
    state.user = null;
    state.membership = null;
    writeAuditLogMock.mockClear();
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@watnest.tech';
  });

  it('401s when not signed in', async () => {
    const res = await POST();
    expect(res.status).toBe(401);
    expect(writeAuditLogMock).not.toHaveBeenCalled();
  });

  it('logs a login for an owner with their business scoped', async () => {
    state.user = { id: 'owner-1', email: 'owner@shop.test' };
    state.membership = { business_id: 'biz-1', role: 'owner' };
    const res = await POST();
    expect(res.status).toBe(200);
    expect(writeAuditLogMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ actorUserId: 'owner-1', actorRole: 'owner', action: 'login', businessId: 'biz-1' }),
    );
  });

  it('logs a platform admin login with no business scope', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    await POST();
    expect(writeAuditLogMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ actorRole: 'platform_admin', businessId: null }),
    );
  });
});
