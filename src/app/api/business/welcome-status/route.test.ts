import { describe, it, expect, beforeEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  welcomeSeenAt: null as string | null,
  membership: null as { business_id: string } | null,
  updateError: null as { message: string } | null,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({
            limit: () => ({
              maybeSingle: async () => ({ data: state.welcomeSeenAt !== null ? { welcome_seen_at: state.welcomeSeenAt } : null, error: null }),
            }),
          }),
        }),
      }),
    }),
  }),
}));

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({
            limit: () => ({ maybeSingle: async () => ({ data: state.membership, error: null }) }),
          }),
        }),
      }),
      update: () => ({
        eq: () => ({
          eq: async () => ({ error: state.updateError }),
        }),
      }),
    }),
  }),
}));

const { GET, POST } = await import('./route');

describe('/api/business/welcome-status', () => {
  beforeEach(() => {
    state.user = null;
    state.welcomeSeenAt = null;
    state.membership = null;
    state.updateError = null;
  });

  describe('GET', () => {
    it('401s when signed out', async () => {
      expect((await GET()).status).toBe(401);
    });

    it('reports unseen when welcome_seen_at is null', async () => {
      state.user = { id: 'u1' };
      const body = await (await GET()).json();
      expect(body).toEqual({ seen: false });
    });

    it('reports seen once welcome_seen_at is set', async () => {
      state.user = { id: 'u1' };
      state.welcomeSeenAt = '2026-01-01T00:00:00Z';
      const body = await (await GET()).json();
      expect(body).toEqual({ seen: true });
    });
  });

  describe('POST', () => {
    it('401s when signed out', async () => {
      expect((await POST()).status).toBe(401);
    });

    it('404s when there is no membership row', async () => {
      state.user = { id: 'u1' };
      expect((await POST()).status).toBe(404);
    });

    it('marks welcome seen', async () => {
      state.user = { id: 'u1' };
      state.membership = { business_id: 'biz-1' };
      const res = await POST();
      expect(res.status).toBe(200);
    });

    it('500s on an update error', async () => {
      state.user = { id: 'u1' };
      state.membership = { business_id: 'biz-1' };
      state.updateError = { message: 'db down' };
      expect((await POST()).status).toBe(500);
    });
  });
});
