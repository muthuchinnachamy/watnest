import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  errors: [] as Record<string, unknown>[],
  businesses: [] as Record<string, unknown>[],
  errorsError: null as { message: string } | null,
  filters: {} as Record<string, unknown>,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
  }),
}));

function chainable(data: unknown, error: unknown = null, count: number | null = null) {
  const builder: Record<string, unknown> = {};
  const chain = (col?: string, val?: unknown) => {
    if (col) state.filters[col] = val;
    return builder;
  };
  builder.select = () => builder;
  builder.order = () => builder;
  builder.eq = chain;
  builder.gte = chain;
  builder.in = chain;
  builder.limit = () => builder;
  builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data, error, count }).then(resolve);
  return builder;
}

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'app_errors') return chainable(state.errors, state.errorsError);
      if (table === 'businesses') return chainable(state.businesses);
      throw new Error(`unexpected table: ${table}`);
    },
  }),
}));

const { GET } = await import('./route');

function makeRequest(query = ''): Request {
  return new Request(`http://localhost/api/admin/errors${query}`);
}

describe('GET /api/admin/errors', () => {
  const ORIGINAL = process.env.PLATFORM_ADMIN_EMAILS;

  beforeEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@watnest.tech';
    state.user = null;
    state.errors = [];
    state.businesses = [];
    state.errorsError = null;
    state.filters = {};
  });

  afterEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL;
  });

  it('403s a non-admin', async () => {
    state.user = { id: 'u1', email: 'owner@shop.test' };
    const res = await GET(makeRequest() as never);
    expect(res.status).toBe(403);
  });

  it('403s an unauthenticated caller', async () => {
    const res = await GET(makeRequest() as never);
    expect(res.status).toBe(403);
  });

  it('returns errors joined with business name for an admin', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.errors = [
      { id: 'e1', business_id: 'biz-1', source: 'webhook', code: 'invalid_signature', message: 'bad sig', context: null, occurred_at: '2026-01-01T00:00:00Z' },
    ];
    state.businesses = [{ id: 'biz-1', name: 'Sri X Textiles' }];

    const res = await GET(makeRequest() as never);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.errors).toEqual([
      expect.objectContaining({ id: 'e1', business_name: 'Sri X Textiles' }),
    ]);
  });

  it('applies businessId/source/since filters from query params', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    await GET(makeRequest('?businessId=biz-2&source=cron&since=2026-01-01') as never);
    expect(state.filters).toEqual({ business_id: 'biz-2', source: 'cron', occurred_at: '2026-01-01' });
  });

  it('500s when the query fails', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.errorsError = { message: 'db down' };
    const res = await GET(makeRequest() as never);
    expect(res.status).toBe(500);
  });
});
