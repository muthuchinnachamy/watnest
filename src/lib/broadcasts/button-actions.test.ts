import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Contact } from '@/types';
import {
  buildButtonPayload,
  parseButtonPayload,
  generateOfferCode,
  isActionExpired,
  buildReplyText,
  claimOrCreateButtonResponse,
  resolveOrSeedBookVisitStage,
  createBookVisitDeal,
  findButtonResponsesByCodeOrPhone,
  markRedeemed,
} from './button-actions';

// ============================================================
// Generic in-memory fake db — select/insert/update with eq/neq/in/
// ilike/order/limit/single/maybeSingle, plus UNIQUE-constraint
// enforcement on insert (code '23505', same as real Postgres) so
// claimOrCreateButtonResponse's retry-on-collision logic has
// something real to retry against.
// ============================================================
type Row = Record<string, unknown>;
interface UniqueConstraint {
  table: string;
  columns: string[];
}

function makeFakeDb(seed: Record<string, Row[]>, uniques: UniqueConstraint[] = []) {
  const tables: Record<string, Row[]> = seed;
  let counter = 0;

  function checkUnique(table: string, candidate: Row) {
    for (const u of uniques.filter((c) => c.table === table)) {
      const conflict = (tables[table] ?? []).some((r) =>
        u.columns.every((c) => candidate[c] !== null && candidate[c] !== undefined && r[c] === candidate[c]),
      );
      if (conflict) {
        const err = new Error('duplicate key value violates unique constraint') as Error & { code: string };
        err.code = '23505';
        throw err;
      }
    }
  }

  function from(table: string) {
    if (!tables[table]) tables[table] = [];
    const rows = tables[table];
    const filters: ((r: Row) => boolean)[] = [];
    let mode: 'select' | 'insert' | 'update' = 'select';
    let insertPayload: Row | Row[] | null = null;
    let updatePatch: Row | null = null;
    let orderCol: string | null = null;
    let orderAsc = true;
    let limitN: number | null = null;

    function execute(): { rows: Row[]; error?: { code?: string; message: string } } {
      if (mode === 'insert') {
        const items = Array.isArray(insertPayload) ? insertPayload : [insertPayload as Row];
        const inserted: Row[] = [];
        // Mirrors button_responses.status's DEFAULT 'new' (migration
        // 020) — real Postgres applies this when the caller omits the
        // column; this fake must too, or tests asserting the default
        // would wrongly see `undefined`.
        const TABLE_DEFAULTS: Record<string, Row> = {
          button_responses: { status: 'new', responded_at: new Date().toISOString() },
        };
        for (const item of items) {
          const row: Row = {
            id: `gen-${table}-${++counter}`,
            created_at: new Date().toISOString(),
            ...TABLE_DEFAULTS[table],
            ...item,
          };
          try {
            checkUnique(table, row);
          } catch (e) {
            const err = e as Error & { code?: string };
            return { rows: [], error: { code: err.code, message: err.message } };
          }
          rows.push(row);
          inserted.push(row);
        }
        return { rows: inserted };
      }

      let matched = rows.filter((r) => filters.every((f) => f(r)));
      if (mode === 'update' && updatePatch) {
        for (const r of matched) Object.assign(r, updatePatch);
      }
      if (orderCol) {
        const col = orderCol;
        matched = [...matched].sort((a, b) => {
          const av = a[col] as string | number;
          const bv = b[col] as string | number;
          const cmp = av < bv ? -1 : av > bv ? 1 : 0;
          return orderAsc ? cmp : -cmp;
        });
      }
      if (limitN != null) matched = matched.slice(0, limitN);
      return { rows: matched };
    }

    const builder = {
      select: () => builder,
      insert: (payload: Row | Row[]) => {
        mode = 'insert';
        insertPayload = payload;
        return builder;
      },
      update: (p: Row) => {
        mode = 'update';
        updatePatch = p;
        return builder;
      },
      eq: (c: string, v: unknown) => {
        filters.push((r) => r[c] === v);
        return builder;
      },
      neq: (c: string, v: unknown) => {
        filters.push((r) => r[c] !== v);
        return builder;
      },
      in: (c: string, vals: unknown[]) => {
        filters.push((r) => vals.includes(r[c]));
        return builder;
      },
      ilike: (c: string, pattern: string) => {
        const re = new RegExp(
          '^' + pattern.split('%').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$',
          'i',
        );
        filters.push((r) => re.test(String(r[c] ?? '')));
        return builder;
      },
      order: (c: string, opts?: { ascending?: boolean }) => {
        orderCol = c;
        orderAsc = opts?.ascending !== false;
        return builder;
      },
      limit: (n: number) => {
        limitN = n;
        return builder;
      },
      maybeSingle: async () => {
        const result = execute();
        if (result.error) return { data: null, error: result.error };
        return { data: result.rows[0] ?? null, error: null };
      },
      single: async () => {
        const result = execute();
        if (result.error) return { data: null, error: result.error };
        if (result.rows.length !== 1) return { data: null, error: { message: 'expected exactly one row' } };
        return { data: result.rows[0], error: null };
      },
      then: (resolve: (v: { data: Row[] | null; error: unknown }) => unknown, reject?: (e: unknown) => unknown) => {
        const result = execute();
        return Promise.resolve(
          result.error ? { data: null, error: result.error } : { data: result.rows, error: null },
        ).then(resolve, reject);
      },
    };
    return builder;
  }

  return { from, __tables: tables } as unknown as SupabaseClient & { __tables: Record<string, Row[]> };
}

const BUTTON_RESPONSE_UNIQUES: UniqueConstraint[] = [
  { table: 'button_responses', columns: ['broadcast_id', 'contact_id', 'action'] },
  { table: 'button_responses', columns: ['code'] },
];

function contact(overrides: Partial<Contact> = {}): Contact {
  return {
    id: 'c-1',
    user_id: 'user-1',
    phone: '+919876543210',
    opt_in_status: 'yes',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('buildButtonPayload / parseButtonPayload', () => {
  it('round-trips for every action', () => {
    for (const action of ['claim_offer', 'book_visit', 'get_details', 'price_list'] as const) {
      const payload = buildButtonPayload(action, 'b-1');
      expect(payload).toBe(`BTN:${action}:b-1`);
      expect(parseButtonPayload(payload)).toEqual({ action, broadcastId: 'b-1' });
    }
  });

  it('returns null for a payload with the wrong prefix', () => {
    expect(parseButtonPayload('OTHER:claim_offer:b-1')).toBeNull();
  });

  it('returns null for an unrecognized action', () => {
    expect(parseButtonPayload('BTN:launch_nukes:b-1')).toBeNull();
  });

  it('returns null for a malformed payload (wrong segment count)', () => {
    expect(parseButtonPayload('BTN:claim_offer')).toBeNull();
    expect(parseButtonPayload('BTN:claim_offer:b-1:extra')).toBeNull();
  });

  it('returns null for plain free-text (not one of ours)', () => {
    expect(parseButtonPayload('hello there')).toBeNull();
  });
});

describe('generateOfferCode', () => {
  it('formats as PREFIX-dddd, uppercased, zero-padded', () => {
    expect(generateOfferCode('diwali', () => 0.0001)).toBe('DIWALI-0001');
    expect(generateOfferCode('sale', () => 0.9999)).toBe('SALE-9999');
  });

  it('defaults to OFFER when prefix is empty', () => {
    expect(generateOfferCode('', () => 0.5)).toBe('OFFER-5000');
  });
});

describe('isActionExpired', () => {
  it('is false when action_valid_until is unset', () => {
    expect(isActionExpired({ action_valid_until: undefined })).toBe(false);
  });

  it('is false before the deadline and true after it', () => {
    const broadcast = { action_valid_until: '2026-06-01T00:00:00Z' };
    expect(isActionExpired(broadcast, new Date('2026-05-31T23:59:59Z'))).toBe(false);
    expect(isActionExpired(broadcast, new Date('2026-06-01T00:00:01Z'))).toBe(true);
  });
});

describe('buildReplyText', () => {
  const businessName = 'Rani Boutique';

  it('claim_offer: fills {code}, {shop}, {date} from the default template', () => {
    const text = buildReplyText({
      action: 'claim_offer',
      broadcast: { action_valid_until: '2026-12-31T00:00:00Z' },
      businessName,
      contact: contact({ name: 'Priya' }),
      code: 'DIWALI-0042',
      lang: 'en',
      now: new Date('2026-06-01T00:00:00Z'),
    });
    expect(text).toBe('Your code: DIWALI-0042. Show this at Rani Boutique before 31 Dec 2026.');
  });

  it('claim_offer: switches to the "offer ended" reply for a genuinely late, never-claimed tap (no code)', () => {
    const text = buildReplyText({
      action: 'claim_offer',
      broadcast: {
        action_valid_until: '2026-01-01T00:00:00Z',
        action_reply_en: 'This should never be used: {code}',
      },
      businessName,
      contact: contact({ name: 'Priya' }),
      code: null,
      lang: 'en',
      now: new Date('2026-06-01T00:00:00Z'),
    });
    expect(text).toBe('Sorry Priya, this offer from Rani Boutique has ended. Watch out for our next one!');
  });

  it('claim_offer: still resends the code past expiry when the contact already claimed before it ended', () => {
    const text = buildReplyText({
      action: 'claim_offer',
      broadcast: { action_valid_until: '2026-01-01T00:00:00Z' },
      businessName,
      contact: contact({ name: 'Priya' }),
      code: 'DIWALI-0042',
      lang: 'en',
      now: new Date('2026-06-01T00:00:00Z'),
    });
    expect(text).toContain('DIWALI-0042');
    expect(text).not.toContain('ended');
  });

  it('book_visit: fills {name} from the default template', () => {
    const text = buildReplyText({
      action: 'book_visit',
      broadcast: {},
      businessName,
      contact: contact({ name: 'Arjun Kumar' }),
      lang: 'en',
    });
    expect(text).toBe('Thanks Arjun! Our team will call you to fix the visit time.');
  });

  it('falls back to "there" when the contact has no name', () => {
    const text = buildReplyText({ action: 'book_visit', broadcast: {}, businessName, contact: null, lang: 'en' });
    expect(text).toContain('Thanks there!');
  });

  it('falls back to "நண்பரே" in Tamil when the contact has no name', () => {
    const text = buildReplyText({ action: 'book_visit', broadcast: {}, businessName, contact: null, lang: 'ta' });
    expect(text).toContain('நண்பரே');
  });

  it('get_details / price_list: use the configured custom reply when the broadcast sets one', () => {
    const text = buildReplyText({
      action: 'get_details',
      broadcast: { action_reply_en: 'Custom details for {shop}!' },
      businessName,
      contact: contact(),
      lang: 'en',
    });
    expect(text).toBe('Custom details for Rani Boutique!');
  });

  it('uses the Tamil template when lang is "ta"', () => {
    const text = buildReplyText({ action: 'price_list', broadcast: {}, businessName, contact: contact(), lang: 'ta' });
    expect(text).toContain('நன்றி');
  });
});

describe('claimOrCreateButtonResponse', () => {
  it('creates a fresh row with a generated code for claim_offer', async () => {
    const db = makeFakeDb({ button_responses: [] }, BUTTON_RESPONSE_UNIQUES);
    const result = await claimOrCreateButtonResponse(db, {
      userId: 'user-1',
      broadcastId: 'b-1',
      contactId: 'c-1',
      action: 'claim_offer',
      offerCodePrefix: 'diwali',
      rand: () => 0.1234,
    });
    expect(result.created).toBe(true);
    expect(result.response.code).toBe('DIWALI-1234');
  });

  it('creates a fresh row with no code for a non-claim_offer action', async () => {
    const db = makeFakeDb({ button_responses: [] }, BUTTON_RESPONSE_UNIQUES);
    const result = await claimOrCreateButtonResponse(db, {
      userId: 'user-1',
      broadcastId: 'b-1',
      contactId: 'c-1',
      action: 'book_visit',
    });
    expect(result.created).toBe(true);
    expect(result.response.code).toBeNull();
  });

  it('is idempotent — a second tap of the same button returns the SAME row, same code, created=false', async () => {
    const db = makeFakeDb({ button_responses: [] }, BUTTON_RESPONSE_UNIQUES);
    const first = await claimOrCreateButtonResponse(db, {
      userId: 'user-1',
      broadcastId: 'b-1',
      contactId: 'c-1',
      action: 'claim_offer',
      offerCodePrefix: 'diwali',
      rand: () => 0.1111,
    });

    const second = await claimOrCreateButtonResponse(db, {
      userId: 'user-1',
      broadcastId: 'b-1',
      contactId: 'c-1',
      action: 'claim_offer',
      offerCodePrefix: 'diwali',
      // Even with a DIFFERENT rand, the second call must resend the
      // first call's code, not mint a new one.
      rand: () => 0.9999,
    });

    expect(second.created).toBe(false);
    expect(second.response.id).toBe(first.response.id);
    expect(second.response.code).toBe(first.response.code);
    expect(db.__tables.button_responses).toHaveLength(1);
  });

  it('retries with a new code on a code collision, without creating a duplicate row', async () => {
    const db = makeFakeDb(
      {
        button_responses: [
          { id: 'existing', broadcast_id: 'other-broadcast', contact_id: 'other-contact', action: 'claim_offer', code: 'DIWALI-1111' },
        ],
      },
      BUTTON_RESPONSE_UNIQUES,
    );
    // First call collides with the pre-seeded code; second call (same
    // rand sequence advanced) must succeed with a different one.
    const sequence = [0.1111, 0.2222];
    let i = 0;
    const rand = vi.fn(() => sequence[i++]);

    const result = await claimOrCreateButtonResponse(db, {
      userId: 'user-1',
      broadcastId: 'b-1',
      contactId: 'c-1',
      action: 'claim_offer',
      offerCodePrefix: 'diwali',
      rand,
    });

    expect(result.created).toBe(true);
    expect(result.response.code).toBe('DIWALI-2222');
    expect(db.__tables.button_responses).toHaveLength(2);
  });

  it('every generated code is globally unique across different contacts/broadcasts', async () => {
    const db = makeFakeDb({ button_responses: [] }, BUTTON_RESPONSE_UNIQUES);
    // Force the same "random" value every time — without the retry
    // loop re-rolling on collision, every call would produce the same
    // code and the second insert would fail the UNIQUE(code) constraint.
    let i = 0;
    const rand = () => {
      const values = [0.5, 0.5, 0.5001];
      return values[Math.min(i++, values.length - 1)];
    };

    const r1 = await claimOrCreateButtonResponse(db, {
      userId: 'user-1',
      broadcastId: 'b-1',
      contactId: 'c-1',
      action: 'claim_offer',
      offerCodePrefix: 'sale',
      rand,
    });
    const r2 = await claimOrCreateButtonResponse(db, {
      userId: 'user-1',
      broadcastId: 'b-1',
      contactId: 'c-2',
      action: 'claim_offer',
      offerCodePrefix: 'sale',
      rand,
    });

    expect(r1.response.code).not.toBe(r2.response.code);
  });
});

describe('resolveOrSeedBookVisitStage / createBookVisitDeal', () => {
  it('seeds a pipeline with 5 default stages plus "Site visit requested" when the account has none', async () => {
    const db = makeFakeDb({ pipelines: [], pipeline_stages: [] });
    const { pipelineId, stageId } = await resolveOrSeedBookVisitStage(db, 'user-1');

    expect(db.__tables.pipelines).toHaveLength(1);
    const stageNames = db.__tables.pipeline_stages.map((s) => s.name);
    expect(stageNames).toContain('Site visit requested');
    expect(stageNames).toHaveLength(6); // 5 defaults + book_visit's own
    expect(db.__tables.pipeline_stages.find((s) => s.id === stageId)?.pipeline_id).toBe(pipelineId);
  });

  it('reuses the existing pipeline and creates "Site visit requested" if missing', async () => {
    const db = makeFakeDb({
      pipelines: [{ id: 'p-1', user_id: 'user-1', created_at: '2026-01-01T00:00:00Z' }],
      pipeline_stages: [{ id: 's-1', pipeline_id: 'p-1', name: 'New Lead', position: 0 }],
    });
    const { pipelineId, stageId } = await resolveOrSeedBookVisitStage(db, 'user-1');
    expect(pipelineId).toBe('p-1');
    expect(db.__tables.pipelines).toHaveLength(1); // no second pipeline created
    const created = db.__tables.pipeline_stages.find((s) => s.id === stageId);
    expect(created?.name).toBe('Site visit requested');
    expect(created?.position).toBe(1);
  });

  it('reuses the stage (no duplicate) on a second book_visit for a different contact', async () => {
    const db = makeFakeDb({
      pipelines: [{ id: 'p-1', user_id: 'user-1', created_at: '2026-01-01T00:00:00Z' }],
      pipeline_stages: [{ id: 's-1', pipeline_id: 'p-1', name: 'New Lead', position: 0 }],
    });
    const first = await resolveOrSeedBookVisitStage(db, 'user-1');
    const second = await resolveOrSeedBookVisitStage(db, 'user-1');
    expect(second.stageId).toBe(first.stageId);
    expect(db.__tables.pipeline_stages.filter((s) => s.name === 'Site visit requested')).toHaveLength(1);
  });

  it('createBookVisitDeal inserts a deal in the resolved pipeline/stage', async () => {
    const db = makeFakeDb({ pipelines: [], pipeline_stages: [], deals: [] });
    const dealId = await createBookVisitDeal(db, {
      userId: 'user-1',
      contactId: 'c-1',
      conversationId: 'conv-1',
      contactName: 'Arjun Kumar',
    });
    const deal = db.__tables.deals.find((d) => d.id === dealId);
    expect(deal).toBeTruthy();
    expect(deal?.contact_id).toBe('c-1');
    expect(deal?.conversation_id).toBe('conv-1');
    expect(deal?.title).toBe('Site visit — Arjun Kumar');
    expect(deal?.status).toBe('open');
    const stage = db.__tables.pipeline_stages.find((s) => s.id === deal?.stage_id);
    expect(stage?.name).toBe('Site visit requested');
  });
});

describe('findButtonResponsesByCodeOrPhone', () => {
  it('finds by code (case-insensitive)', async () => {
    const db = makeFakeDb({
      button_responses: [
        { id: 'r-1', user_id: 'user-1', code: 'DIWALI-1234', contact_id: 'c-1', action: 'claim_offer' },
      ],
      contacts: [],
      broadcasts: [],
    });
    const results = await findButtonResponsesByCodeOrPhone(db, 'user-1', 'diwali-1234');
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe('r-1');
  });

  it('finds by phone via a matching contact', async () => {
    const db = makeFakeDb({
      contacts: [{ id: 'c-1', user_id: 'user-1', phone: '+919876543210' }],
      button_responses: [
        { id: 'r-1', user_id: 'user-1', contact_id: 'c-1', action: 'claim_offer', code: 'SALE-0001', responded_at: '2026-01-01' },
      ],
      broadcasts: [],
    });
    const results = await findButtonResponsesByCodeOrPhone(db, 'user-1', '9876543210');
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe('r-1');
  });

  it('returns an empty array for a phone that matches no contact', async () => {
    const db = makeFakeDb({ contacts: [], button_responses: [], broadcasts: [] });
    expect(await findButtonResponsesByCodeOrPhone(db, 'user-1', '9999999999')).toEqual([]);
  });

  it('returns an empty array for a blank query', async () => {
    const db = makeFakeDb({ contacts: [], button_responses: [], broadcasts: [] });
    expect(await findButtonResponsesByCodeOrPhone(db, 'user-1', '   ')).toEqual([]);
  });
});

describe('markRedeemed', () => {
  it('redeems a "new" response and records who/how much', async () => {
    const db = makeFakeDb({
      button_responses: [{ id: 'r-1', status: 'new', action: 'claim_offer', code: 'SALE-0001' }],
    });
    const result = await markRedeemed(db, { id: 'r-1', redeemedBy: 'staff-1', billAmount: 1500 });
    expect(result.updated).toBe(true);
    expect(result.response?.status).toBe('redeemed');
    expect(db.__tables.button_responses[0].bill_amount).toBe(1500);
    expect(db.__tables.button_responses[0].redeemed_by).toBe('staff-1');
  });

  it('prevents double redemption — a second attempt on an already-redeemed row updates nothing', async () => {
    const db = makeFakeDb({
      button_responses: [{ id: 'r-1', status: 'redeemed', action: 'claim_offer', code: 'SALE-0001', bill_amount: 1500 }],
    });
    const result = await markRedeemed(db, { id: 'r-1', redeemedBy: 'staff-2', billAmount: 9999 });
    expect(result.updated).toBe(false);
    // Original values untouched by the second attempt.
    expect(db.__tables.button_responses[0].bill_amount).toBe(1500);
  });
});

