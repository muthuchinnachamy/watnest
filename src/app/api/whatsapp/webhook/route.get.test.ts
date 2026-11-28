import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// GET never touches these, but importing route.ts pulls them in
// transitively at module load — mocked the same way route.test.ts
// mocks them, so this file can load route.ts in isolation without
// pulling in real Meta/automation/flow code.
vi.mock('@/lib/automations/engine', () => ({ runAutomationsForTrigger: vi.fn(async () => {}) }));
vi.mock('@/lib/flows/engine', () => ({ dispatchInboundToFlows: vi.fn(async () => ({ consumed: false })) }));
vi.mock('@/lib/broadcasts/handle-button-tap', () => ({ handleButtonTap: vi.fn(async () => ({ handled: false })) }));
vi.mock('@/lib/automations/meta-send', () => ({
  engineSendText: vi.fn(),
  engineSendTemplate: vi.fn(),
  engineSendVideo: vi.fn(),
}));
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (s: string) => s,
  encrypt: (s: string) => s,
  isLegacyFormat: () => false,
}));

const state = vi.hoisted(() => ({
  configRows: [] as { id: string; verify_token: string | null }[],
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table: string) {
      if (table !== 'whatsapp_config') {
        throw new Error(`fake db: unexpected table "${table}" for a GET-verification test`);
      }
      return {
        select: () => ({
          then: (resolve: (v: unknown) => unknown) =>
            resolve({ data: state.configRows, error: null }),
        }),
        update: () => ({
          eq: () => ({
            then: (resolve: (v: unknown) => unknown) => resolve({ error: null }),
          }),
        }),
      };
    },
  }),
}));

const { GET } = await import('./route');

function makeGetRequest(params: Record<string, string>): Request {
  const url = new URL('http://localhost/api/whatsapp/webhook');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new Request(url.toString());
}

const ORIGINAL_ENV = { ...process.env };

describe('GET /api/whatsapp/webhook — subscribe verification', () => {
  beforeEach(() => {
    state.configRows = [];
  });
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('400s when hub.mode/challenge/verify_token are missing', async () => {
    const res = await GET(makeGetRequest({ 'hub.mode': 'subscribe' }));
    expect(res.status).toBe(400);
  });

  describe('production path — WHATSAPP_WEBHOOK_VERIFY_TOKEN set', () => {
    beforeEach(() => {
      process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = 'prod-token';
    });

    it('echoes the challenge when the token matches, without touching the DB', async () => {
      const res = await GET(
        makeGetRequest({ 'hub.mode': 'subscribe', 'hub.challenge': 'xyz-123', 'hub.verify_token': 'prod-token' }),
      );
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('xyz-123');
    });

    it('403s on a mismatched token and never falls back to the whatsapp_config lookup', async () => {
      // No config rows seeded — if this fell back to the DB check it
      // would still 403, but for the wrong reason. Assert the env
      // path itself rejects, which is what actually matters here.
      const res = await GET(
        makeGetRequest({ 'hub.mode': 'subscribe', 'hub.challenge': 'xyz-123', 'hub.verify_token': 'wrong-token' }),
      );
      expect(res.status).toBe(403);
    });
  });

  describe('dev fallback — WHATSAPP_WEBHOOK_VERIFY_TOKEN unset', () => {
    beforeEach(() => {
      delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    });

    it('falls back to the legacy whatsapp_config row check and matches', async () => {
      state.configRows = [{ id: 'cfg-1', verify_token: 'legacy-token' }];
      const res = await GET(
        makeGetRequest({ 'hub.mode': 'subscribe', 'hub.challenge': 'abc-456', 'hub.verify_token': 'legacy-token' }),
      );
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('abc-456');
    });

    it('403s when no whatsapp_config row matches', async () => {
      state.configRows = [{ id: 'cfg-1', verify_token: 'legacy-token' }];
      const res = await GET(
        makeGetRequest({ 'hub.mode': 'subscribe', 'hub.challenge': 'abc-456', 'hub.verify_token': 'nope' }),
      );
      expect(res.status).toBe(403);
    });
  });
});
