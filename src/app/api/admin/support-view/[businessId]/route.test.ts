import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  business: null as Record<string, unknown> | null,
  account: null as Record<string, unknown> | null,
  conversations: [] as Record<string, unknown>[],
  broadcasts: [] as Record<string, unknown>[],
  templates: [] as Record<string, unknown>[],
  contacts: [] as Record<string, unknown>[],
  contactsCount: 0,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
  }),
}));

function chainable(data: unknown, count: number | null = null) {
  const builder: Record<string, unknown> = {};
  const chain = () => builder;
  builder.select = chain;
  builder.eq = chain;
  builder.order = chain;
  builder.limit = chain;
  builder.maybeSingle = async () => ({ data, error: null });
  builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data, error: null, count }).then(resolve);
  return builder;
}

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      switch (table) {
        case 'businesses':
          return chainable(state.business);
        case 'whatsapp_accounts':
          return chainable(state.account);
        case 'conversations':
          return chainable(state.conversations);
        case 'broadcasts':
          return chainable(state.broadcasts);
        case 'message_templates':
          return chainable(state.templates);
        case 'contacts':
          return chainable(state.contacts, state.contactsCount);
        default:
          throw new Error(`unexpected table: ${table}`);
      }
    },
  }),
}));

const { GET } = await import('./route');

function params(businessId = 'biz-1') {
  return { params: Promise.resolve({ businessId }) };
}

describe('GET /api/admin/support-view/[businessId]', () => {
  const ORIGINAL = process.env.PLATFORM_ADMIN_EMAILS;

  beforeEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@watnest.tech';
    state.user = null;
    state.business = null;
    state.account = null;
    state.conversations = [];
    state.broadcasts = [];
    state.templates = [];
    state.contacts = [];
    state.contactsCount = 0;
  });
  afterEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL;
  });

  it('403s a non-admin', async () => {
    state.user = { id: 'u1', email: 'owner@shop.test' };
    const res = await GET(new Request('http://localhost') as never, params());
    expect(res.status).toBe(403);
  });

  it('404s an unknown business', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const res = await GET(new Request('http://localhost') as never, params());
    expect(res.status).toBe(404);
  });

  it('aggregates business/account/conversations/broadcasts/template counts/contacts count', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.business = { id: 'biz-1', name: 'Sri X Textiles', plan: 'business', status: 'active', trial_ends_at: null };
    state.account = { phone_number_id: '123', display_phone: '+919876543210', display_name: 'Sri X', status: 'connected', quality_rating: 'GREEN' };
    state.conversations = [{ id: 'c1', last_message_text: 'hi', last_message_at: '2026-01-01T00:00:00Z' }];
    state.broadcasts = [{ id: 'b1', name: 'Offer', status: 'sent' }];
    state.templates = [{ status: 'Approved' }, { status: 'Approved' }, { status: 'Rejected' }];
    state.contactsCount = 42;

    const res = await GET(new Request('http://localhost') as never, params());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.business.name).toBe('Sri X Textiles');
    expect(body.whatsapp_account.display_name).toBe('Sri X');
    expect(body.conversations).toHaveLength(1);
    expect(body.broadcasts).toHaveLength(1);
    expect(body.template_status_counts).toEqual({ Approved: 2, Rejected: 1 });
    expect(body.contacts_count).toBe(42);
  });
});
