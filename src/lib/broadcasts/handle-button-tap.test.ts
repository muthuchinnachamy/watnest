import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Contact } from '@/types';
import { buildButtonPayload } from './button-actions';
import { handleButtonTap } from './handle-button-tap';

// ============================================================
// Generic in-memory fake db — same shape as button-actions.test.ts's
// (kept as its own copy here, matching this repo's convention of
// self-contained test files — see claim.test.ts / worker.test.ts).
// select/insert/update with eq/neq/in/ilike/order/limit/single/
// maybeSingle, plus UNIQUE-constraint enforcement on insert (code
// '23505', same as real Postgres) so claimOrCreateButtonResponse's
// retry-on-collision logic has something real to retry against.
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

describe('handleButtonTap', () => {
  const uniques: UniqueConstraint[] = [...BUTTON_RESPONSE_UNIQUES];

  function baseSeed(broadcastOverrides: Row = {}) {
    return {
      broadcasts: [
        {
          id: 'b-1',
          user_id: 'user-1',
          name: 'Diwali Sale',
          button_action: 'claim_offer',
          offer_code_prefix: 'diwali',
          action_valid_until: null,
          action_reply_en: null,
          action_reply_ta: null,
          header_image_url: null,
          ...broadcastOverrides,
        },
      ],
      button_responses: [] as Row[],
      pipelines: [] as Row[],
      pipeline_stages: [] as Row[],
      deals: [] as Row[],
    };
  }

  it('returns handled:false for a payload that is not ours', async () => {
    const db = makeFakeDb(baseSeed(), uniques);
    const result = await handleButtonTap({
      db,
      userId: 'user-1',
      contactId: 'c-1',
      conversationId: 'conv-1',
      contact: contact(),
      businessName: 'Rani Boutique',
      payload: 'not a button payload',
      lang: 'en',
    });
    expect(result.handled).toBe(false);
  });

  it('returns handled:false when the broadcast belongs to a different user (cross-tenant guard)', async () => {
    const db = makeFakeDb(baseSeed({ user_id: 'someone-else' }), uniques);
    const result = await handleButtonTap({
      db,
      userId: 'user-1',
      contactId: 'c-1',
      conversationId: 'conv-1',
      contact: contact(),
      businessName: 'Rani Boutique',
      payload: buildButtonPayload('claim_offer', 'b-1'),
      lang: 'en',
    });
    expect(result.handled).toBe(false);
  });

  it('claim_offer: creates a response, sends a reply containing the code', async () => {
    const db = makeFakeDb(baseSeed(), uniques);
    const sendText = vi.fn(async () => ({ whatsapp_message_id: 'wamid.1' }));
    const result = await handleButtonTap({
      db,
      userId: 'user-1',
      contactId: 'c-1',
      conversationId: 'conv-1',
      contact: contact({ name: 'Priya' }),
      businessName: 'Rani Boutique',
      payload: buildButtonPayload('claim_offer', 'b-1'),
      lang: 'en',
      sendText,
    });

    expect(result.handled).toBe(true);
    expect(result.action).toBe('claim_offer');
    expect(sendText).toHaveBeenCalledTimes(1);
    expect(sendText).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringMatching(/^Your code: DIWALI-\d{4}\./) }),
    );
    expect(db.__tables.button_responses).toHaveLength(1);
  });

  it('claim_offer: a second tap resends the same code and does not create a second row', async () => {
    const db = makeFakeDb(baseSeed(), uniques);
    const sendText = vi.fn(async () => ({ whatsapp_message_id: 'wamid.1' }));
    const args = {
      db,
      userId: 'user-1',
      contactId: 'c-1',
      conversationId: 'conv-1',
      contact: contact({ name: 'Priya' }),
      businessName: 'Rani Boutique',
      payload: buildButtonPayload('claim_offer', 'b-1'),
      lang: 'en' as const,
      sendText,
    };
    const first = await handleButtonTap(args);
    const second = await handleButtonTap(args);

    expect(db.__tables.button_responses).toHaveLength(1);
    expect(second.responseId).toBe(first.responseId);
    expect(second.replyText).toBe(first.replyText);
  });

  it('claim_offer: a late first tap gets "offer ended" and no code is allocated', async () => {
    const db = makeFakeDb(baseSeed({ action_valid_until: '2026-01-01T00:00:00Z' }), uniques);
    const sendText = vi.fn(async () => ({ whatsapp_message_id: 'wamid.1' }));
    const result = await handleButtonTap({
      db,
      userId: 'user-1',
      contactId: 'c-1',
      conversationId: 'conv-1',
      contact: contact({ name: 'Priya' }),
      businessName: 'Rani Boutique',
      payload: buildButtonPayload('claim_offer', 'b-1'),
      lang: 'en',
      now: new Date('2026-06-01T00:00:00Z'),
      sendText,
    });
    expect(result.replyText).toContain('ended');
    expect(db.__tables.button_responses[0].code).toBeNull();
  });

  it('book_visit: creates a deal (status booked) on the first tap, replies, and never duplicates the deal on a repeat tap', async () => {
    const db = makeFakeDb(baseSeed({ button_action: 'book_visit' }), uniques);
    const sendText = vi.fn(async () => ({ whatsapp_message_id: 'wamid.1' }));
    const args = {
      db,
      userId: 'user-1',
      contactId: 'c-1',
      conversationId: 'conv-1',
      contact: contact({ name: 'Arjun Kumar' }),
      businessName: 'Rani Builders',
      payload: buildButtonPayload('book_visit', 'b-1'),
      lang: 'en' as const,
      sendText,
    };

    const first = await handleButtonTap(args);
    expect(first.dealId).toBeTruthy();
    expect(db.__tables.deals).toHaveLength(1);
    expect(db.__tables.button_responses[0].status).toBe('booked');
    expect(sendText).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining('Thanks Arjun!') }),
    );

    const second = await handleButtonTap(args);
    expect(second.dealId).toBeUndefined();
    expect(db.__tables.deals).toHaveLength(1);
  });

  it('get_details: replies with text and resends the broadcast image when header_image_url is set', async () => {
    const db = makeFakeDb(
      baseSeed({ button_action: 'get_details', header_image_url: 'https://cdn.example.com/catalog.jpg' }),
      uniques,
    );
    const sendText = vi.fn(async () => ({ whatsapp_message_id: 'wamid.1' }));
    const sendImage = vi.fn(async () => ({ whatsapp_message_id: 'wamid.2' }));
    const result = await handleButtonTap({
      db,
      userId: 'user-1',
      contactId: 'c-1',
      conversationId: 'conv-1',
      contact: contact({ name: 'Meena' }),
      businessName: 'Rani Showroom',
      payload: buildButtonPayload('get_details', 'b-1'),
      lang: 'en',
      sendText,
      sendImage,
    });
    expect(result.handled).toBe(true);
    expect(sendText).toHaveBeenCalledTimes(1);
    expect(sendImage).toHaveBeenCalledWith(
      expect.objectContaining({ imageUrl: 'https://cdn.example.com/catalog.jpg' }),
    );
    expect(db.__tables.button_responses[0].status).toBe('new');
  });

  it('get_details: skips the image resend when the broadcast has no header_image_url', async () => {
    const db = makeFakeDb(baseSeed({ button_action: 'get_details' }), uniques);
    const sendText = vi.fn(async () => ({ whatsapp_message_id: 'wamid.1' }));
    const sendImage = vi.fn(async () => ({ whatsapp_message_id: 'wamid.2' }));
    await handleButtonTap({
      db,
      userId: 'user-1',
      contactId: 'c-1',
      conversationId: 'conv-1',
      contact: contact(),
      businessName: 'Rani Showroom',
      payload: buildButtonPayload('get_details', 'b-1'),
      lang: 'en',
      sendText,
      sendImage,
    });
    expect(sendImage).not.toHaveBeenCalled();
  });

  it('never throws when the reply send fails — the tracked row still exists', async () => {
    const db = makeFakeDb(baseSeed(), uniques);
    const sendText = vi.fn(async () => {
      throw new Error('Meta is down');
    });
    const result = await handleButtonTap({
      db,
      userId: 'user-1',
      contactId: 'c-1',
      conversationId: 'conv-1',
      contact: contact(),
      businessName: 'Rani Boutique',
      payload: buildButtonPayload('claim_offer', 'b-1'),
      lang: 'en',
      sendText,
    });
    expect(result.handled).toBe(true);
    expect(db.__tables.button_responses).toHaveLength(1);
  });
});
