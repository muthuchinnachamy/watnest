import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

// vi.mock factories are hoisted above imports, so any state they close
// over must come from vi.hoisted() — a plain top-level const wouldn't
// be initialized yet when the factory runs.
const state = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  role: 'owner' as 'owner' | 'manager' | 'staff',
  contacts: [] as { id: string; user_id: string; business_id: string }[],
  consentSettings: null as { send_rate_per_second: number; business_id: string } | null,
  insertedRecipients: [] as Record<string, unknown>[],
  failRecipientInsert: false,
  broadcasts: [] as Record<string, unknown>[],
}));

const uploadMediaMock = vi.hoisted(() => vi.fn(async () => ({ mediaId: 'media-abc' })));
vi.mock('@/lib/whatsapp/meta-api', () => ({ uploadMedia: uploadMediaMock }));
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'plain-access-token' }));

// Phase 1 — account-resolver.ts needs the service-role admin client,
// not the user-session '@/lib/supabase/server' one mocked below.
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'business_users') {
        return chainableSelect([{ user_id: 'user-1', business_id: 'business-1' }]);
      }
      if (table === 'whatsapp_accounts') {
        return chainableSelect([
          {
            business_id: 'business-1',
            phone_number_id: 'pnid-1',
            waba_id: 'waba-1',
            token_source: 'platform_system_user',
            access_token_encrypted: null,
            is_default: true,
          },
        ]);
      }
      throw new Error(`unexpected table in admin-client test fake: ${table}`);
    },
  }),
}));

interface Row {
  [key: string]: unknown;
}

function chainableSelect(rows: Row[]) {
  const filters: ((r: Row) => boolean)[] = [];
  const builder = {
    select: () => builder,
    eq: (col: string, val: unknown) => {
      filters.push((r) => r[col] === val);
      return builder;
    },
    in: (col: string, vals: unknown[]) => {
      filters.push((r) => vals.includes(r[col]));
      return builder;
    },
    order: () => builder,
    limit: () => builder,
    single: async () => {
      const matched = rows.filter((r) => filters.every((f) => f(r)));
      return matched.length === 1
        ? { data: matched[0], error: null }
        : { data: null, error: { message: 'not found' } };
    },
    maybeSingle: async () => {
      const matched = rows.filter((r) => filters.every((f) => f(r)));
      return { data: matched[0] ?? null, error: null };
    },
    update: () => ({ eq: async () => ({ data: null, error: null }) }),
    then: (
      resolve: (v: { data: Row[]; error: null }) => unknown,
      reject?: (e: unknown) => unknown,
    ) => {
      const matched = rows.filter((r) => filters.every((f) => f(r)));
      return Promise.resolve({ data: matched, error: null }).then(resolve, reject);
    },
  };
  return builder;
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () =>
        state.user
          ? { data: { user: state.user }, error: null }
          : { data: { user: null }, error: { message: 'Unauthorized' } },
    },
    from: (table: string) => {
      // RBAC v2: requireAction(...'broadcasts.send') reads the
      // caller's role through this (user-session) client.
      if (table === 'business_users')
        return chainableSelect([{ business_id: 'business-1', user_id: 'user-1', role: state.role }]);
      if (table === 'whatsapp_config')
        return chainableSelect([
          { id: 'cfg-1', user_id: 'user-1', phone_number_id: 'pnid-1', access_token: 'encrypted-token' },
        ]);
      if (table === 'contacts') return chainableSelect(state.contacts as unknown as Row[]);
      if (table === 'consent_settings') {
        return chainableSelect(state.consentSettings ? [state.consentSettings as unknown as Row] : []);
      }
      if (table === 'broadcasts') {
        return {
          insert: (payload: Row) => ({
            select: () => ({
              single: async () => {
                const row = { id: `b-${state.broadcasts.length + 1}`, ...payload };
                state.broadcasts.push(row);
                return { data: row, error: null };
              },
            }),
          }),
          update: () => ({ eq: async () => ({ data: null, error: null }) }),
        };
      }
      if (table === 'broadcast_recipients') {
        return {
          insert: async (payload: Row[]) => {
            if (state.failRecipientInsert) {
              return { error: { message: 'insert failed' } };
            }
            state.insertedRecipients.push(...payload);
            return { error: null };
          },
        };
      }
      throw new Error(`unexpected table in test: ${table}`);
    },
  }),
}));

const { POST } = await import('./route');

function makeRequest(body: unknown): Request {
  return new Request('http://localhost/api/whatsapp/broadcast', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const CONTACT_A = { id: '11111111-1111-4111-8111-111111111111', user_id: 'user-1', business_id: 'business-1' };
const CONTACT_B = { id: '22222222-2222-4222-8222-222222222222', user_id: 'user-1', business_id: 'business-1' };
// A different business's contact — never resolves for this (business-1) caller.
const FOREIGN_CONTACT = { id: '99999999-9999-4999-8999-999999999999', user_id: 'someone-else', business_id: 'business-2' };

beforeEach(() => {
  __resetRateLimitForTests();
  state.user = { id: 'user-1' };
  state.role = 'owner';
  state.contacts = [CONTACT_A, CONTACT_B];
  state.consentSettings = null;
  state.insertedRecipients = [];
  state.failRecipientInsert = false;
  state.broadcasts = [];
  uploadMediaMock.mockClear();
  uploadMediaMock.mockResolvedValue({ mediaId: 'media-abc' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      headers: new Headers({ 'content-type': 'image/jpeg' }),
      arrayBuffer: async () => new ArrayBuffer(100),
    })),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('POST /api/whatsapp/broadcast — T6 queue-and-return', () => {
  it('creates a queued broadcast and returns 202 immediately, without sending anything', async () => {
    const res = await POST(
      makeRequest({
        name: 'Diwali Sale',
        template_name: 'offer_template',
        template_language: 'en_US',
        template_variables: { '1': { type: 'field', value: 'name' } },
        contactIds: [CONTACT_A.id, CONTACT_B.id],
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(202);
    expect(body.status).toBe('queued');
    expect(body.queued).toBe(2);
    expect(state.insertedRecipients).toHaveLength(2);
    expect(state.insertedRecipients.every((r) => r.status === 'queued')).toBe(true);
  });

  it('creates a "scheduled" broadcast with a future scheduled_at, and run_at matches it', async () => {
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const res = await POST(
      makeRequest({
        name: 'Scheduled campaign',
        template_name: 'offer_template',
        contactIds: [CONTACT_A.id],
        scheduled_at: future,
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(202);
    expect(body.status).toBe('scheduled');
    expect(state.broadcasts[0].scheduled_at).toBe(future);
    expect(state.insertedRecipients[0].run_at).toBe(future);
  });

  it('ignores a scheduled_at in the past — treated as an immediate send', async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const res = await POST(
      makeRequest({
        name: 'x',
        template_name: 'offer_template',
        contactIds: [CONTACT_A.id],
        scheduled_at: past,
      }),
    );
    const body = await res.json();
    expect(body.status).toBe('queued');
    expect(state.broadcasts[0].scheduled_at).toBeNull();
  });

  it('drops a contactId that does not belong to this business, keeping the rest', async () => {
    state.contacts = [CONTACT_A]; // FOREIGN_CONTACT never resolves for this business
    const res = await POST(
      makeRequest({
        name: 'x',
        template_name: 'offer_template',
        contactIds: [CONTACT_A.id, FOREIGN_CONTACT.id],
      }),
    );
    const body = await res.json();
    expect(body.queued).toBe(1);
    expect(state.insertedRecipients).toHaveLength(1);
    expect(state.insertedRecipients[0].contact_id).toBe(CONTACT_A.id);
  });

  it('rejects with 400 when every contactId is foreign/unowned', async () => {
    state.contacts = [];
    const res = await POST(
      makeRequest({ name: 'x', template_name: 'offer_template', contactIds: [FOREIGN_CONTACT.id] }),
    );
    expect(res.status).toBe(400);
    expect(state.insertedRecipients).toHaveLength(0);
  });

  it('snapshots rate_per_second from consent_settings, clamped to the 1-20 hard range', async () => {
    state.consentSettings = { send_rate_per_second: 999, business_id: 'business-1' };
    await POST(
      makeRequest({ name: 'x', template_name: 'offer_template', contactIds: [CONTACT_A.id] }),
    );
    expect(state.broadcasts[0].rate_per_second).toBe(20);
  });

  it('defaults rate_per_second to 10 when consent_settings has no row', async () => {
    await POST(
      makeRequest({ name: 'x', template_name: 'offer_template', contactIds: [CONTACT_A.id] }),
    );
    expect(state.broadcasts[0].rate_per_second).toBe(10);
  });

  it('rejects with 401 when unauthenticated', async () => {
    state.user = null;
    const res = await POST(makeRequest({ name: 'x', template_name: 'offer_template', contactIds: [CONTACT_A.id] }));
    expect(res.status).toBe(401);
  });

  it("rejects with 403 a staff caller — broadcasts.send is owner/manager only (RBAC v2)", async () => {
    state.role = 'staff';
    const res = await POST(makeRequest({ name: 'x', template_name: 'offer_template', contactIds: [CONTACT_A.id] }));
    expect(res.status).toBe(403);
  });

  it('allows a manager to send a broadcast (RBAC v2)', async () => {
    state.role = 'manager';
    const res = await POST(makeRequest({ name: 'x', template_name: 'offer_template', contactIds: [CONTACT_A.id] }));
    expect(res.status).toBe(202);
  });

  it('rejects with 400 when name is missing', async () => {
    const res = await POST(makeRequest({ template_name: 'offer_template', contactIds: [CONTACT_A.id] }));
    expect(res.status).toBe(400);
  });

  it('rejects with 400 when template_name is missing', async () => {
    const res = await POST(makeRequest({ name: 'x', contactIds: [CONTACT_A.id] }));
    expect(res.status).toBe(400);
  });

  it('rejects with 400 when contactIds is missing or empty', async () => {
    const res = await POST(makeRequest({ name: 'x', template_name: 'offer_template', contactIds: [] }));
    expect(res.status).toBe(400);
  });

  it('rejects the legacy recipients shape — contactIds is required now', async () => {
    const res = await POST(
      makeRequest({
        name: 'x',
        template_name: 'offer_template',
        recipients: [{ contactId: CONTACT_A.id, params: [] }],
      }),
    );
    expect(res.status).toBe(400);
  });

  it('flips the broadcast to failed and reports 500 if the recipient insert fails', async () => {
    state.failRecipientInsert = true;
    const res = await POST(
      makeRequest({ name: 'x', template_name: 'offer_template', contactIds: [CONTACT_A.id] }),
    );
    expect(res.status).toBe(500);
  });
});

describe('POST /api/whatsapp/broadcast — T7 IMAGE header upload', () => {
  it('uploads the header image to Meta once and stores the resulting media id', async () => {
    const res = await POST(
      makeRequest({
        name: 'Diwali Sale',
        template_name: 'offer_image_v1',
        contactIds: [CONTACT_A.id, CONTACT_B.id],
        headerImageUrl: 'https://storage.example.com/broadcast-images/user-1/offer.jpg',
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(202);
    expect(uploadMediaMock).toHaveBeenCalledTimes(1);
    expect(uploadMediaMock).toHaveBeenCalledWith(
      expect.objectContaining({ phoneNumberId: 'pnid-1', mimeType: 'image/jpeg' }),
    );
    expect(state.broadcasts[0].header_media_id).toBe('media-abc');
    expect(state.broadcasts[0].header_image_url).toBe(
      'https://storage.example.com/broadcast-images/user-1/offer.jpg',
    );
    expect(body.broadcastId).toBe(state.broadcasts[0].id);
  });

  it('stores null header fields when no headerImageUrl is given', async () => {
    await POST(
      makeRequest({ name: 'x', template_name: 'plain_text_template', contactIds: [CONTACT_A.id] }),
    );
    expect(uploadMediaMock).not.toHaveBeenCalled();
    expect(state.broadcasts[0].header_media_id).toBeNull();
    expect(state.broadcasts[0].header_image_url).toBeNull();
  });

  it('rejects with 400 when the header image URL cannot be fetched', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) })));
    const res = await POST(
      makeRequest({
        name: 'x',
        template_name: 'offer_image_v1',
        contactIds: [CONTACT_A.id],
        headerImageUrl: 'https://storage.example.com/broken.jpg',
      }),
    );
    expect(res.status).toBe(400);
    expect(uploadMediaMock).not.toHaveBeenCalled();
  });

  it('rejects with 400 when the fetched content-type is not jpeg/png', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        headers: new Headers({ 'content-type': 'image/gif' }),
        arrayBuffer: async () => new ArrayBuffer(100),
      })),
    );
    const res = await POST(
      makeRequest({
        name: 'x',
        template_name: 'offer_image_v1',
        contactIds: [CONTACT_A.id],
        headerImageUrl: 'https://storage.example.com/offer.gif',
      }),
    );
    expect(res.status).toBe(400);
    expect(uploadMediaMock).not.toHaveBeenCalled();
  });

  it('rejects with 400 when the fetched image exceeds the 5 MB limit', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        headers: new Headers({ 'content-type': 'image/jpeg' }),
        arrayBuffer: async () => new ArrayBuffer(6 * 1024 * 1024),
      })),
    );
    const res = await POST(
      makeRequest({
        name: 'x',
        template_name: 'offer_image_v1',
        contactIds: [CONTACT_A.id],
        headerImageUrl: 'https://storage.example.com/huge.jpg',
      }),
    );
    expect(res.status).toBe(400);
    expect(uploadMediaMock).not.toHaveBeenCalled();
  });

  it('rejects with 502 and creates no broadcast when the Meta upload itself fails', async () => {
    uploadMediaMock.mockRejectedValue(new Error('Meta API error: 500'));
    const broadcastsBefore = state.broadcasts.length;
    const res = await POST(
      makeRequest({
        name: 'x',
        template_name: 'offer_image_v1',
        contactIds: [CONTACT_A.id],
        headerImageUrl: 'https://storage.example.com/offer.jpg',
      }),
    );
    expect(res.status).toBe(502);
    expect(state.broadcasts.length).toBe(broadcastsBefore);
  });
});

describe('POST /api/whatsapp/broadcast — T8 button action config', () => {
  it('stores the button action config on the broadcast row', async () => {
    const res = await POST(
      makeRequest({
        name: 'Diwali Sale',
        template_name: 'offer_image_v1',
        contactIds: [CONTACT_A.id],
        buttonAction: 'claim_offer',
        offerCodePrefix: 'diwali',
        actionValidUntil: new Date(Date.now() + 86_400_000).toISOString(),
        actionReplyEn: 'Custom reply {code}',
      }),
    );
    expect(res.status).toBe(202);
    expect(state.broadcasts[0].button_action).toBe('claim_offer');
    expect(state.broadcasts[0].offer_code_prefix).toBe('diwali');
    expect(state.broadcasts[0].action_reply_en).toBe('Custom reply {code}');
  });

  it('stores null button-action fields when none is given', async () => {
    await POST(makeRequest({ name: 'x', template_name: 'offer_image_v1', contactIds: [CONTACT_A.id] }));
    expect(state.broadcasts[0].button_action).toBeNull();
    expect(state.broadcasts[0].offer_code_prefix).toBeNull();
    expect(state.broadcasts[0].action_valid_until).toBeNull();
  });

  it('rejects an unrecognized button action with 400', async () => {
    const res = await POST(
      makeRequest({
        name: 'x',
        template_name: 'offer_image_v1',
        contactIds: [CONTACT_A.id],
        buttonAction: 'launch_nukes',
      }),
    );
    expect(res.status).toBe(400);
  });
});
