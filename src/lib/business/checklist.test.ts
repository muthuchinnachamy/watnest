import { describe, it, expect } from 'vitest';
import { buildOnboardingChecklist, loadOnboardingChecklistSignals } from './checklist';

function chainable(result: unknown) {
  const obj = {
    select: () => obj,
    eq: () => obj,
    maybeSingle: async () => result,
    then: (resolve: (v: unknown) => unknown) => resolve(result),
  };
  return obj;
}

// Routes by table name so the Promise.all count queries (templates/
// contacts/broadcasts) don't need their own per-call sequencing — only
// the whatsapp_accounts row (the one under test) varies per test.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fakeDb(accountResult: unknown): any {
  return {
    from: (table: string) =>
      table === 'whatsapp_accounts' ? chainable(accountResult) : chainable({ count: 0 }),
  };
}

describe('buildOnboardingChecklist', () => {
  it('marks every computable item incomplete for a brand-new business', () => {
    const items = buildOnboardingChecklist({
      numberConnected: false,
      approvedTemplateCount: 0,
      optInCount: 0,
      broadcastCount: 0,
    });
    expect(items.find((i) => i.key === 'number_connected')?.done).toBe(false);
    expect(items.find((i) => i.key === 'templates_approved')?.done).toBe(false);
    expect(items.find((i) => i.key === 'opt_ins_50')?.done).toBe(false);
    expect(items.find((i) => i.key === 'first_broadcast')?.done).toBe(false);
  });

  it('marks items done once their threshold is met', () => {
    const items = buildOnboardingChecklist({
      numberConnected: true,
      approvedTemplateCount: 2,
      optInCount: 50,
      broadcastCount: 1,
    });
    expect(items.find((i) => i.key === 'number_connected')?.done).toBe(true);
    expect(items.find((i) => i.key === 'templates_approved')?.done).toBe(true);
    expect(items.find((i) => i.key === 'opt_ins_50')?.done).toBe(true);
    expect(items.find((i) => i.key === 'first_broadcast')?.done).toBe(true);
  });

  it('49 opt-ins is not yet 50', () => {
    const items = buildOnboardingChecklist({
      numberConnected: true,
      approvedTemplateCount: 1,
      optInCount: 49,
      broadcastCount: 0,
    });
    expect(items.find((i) => i.key === 'opt_ins_50')?.done).toBe(false);
  });

  it('flags offer_set and qr_downloaded as coming soon, not done', () => {
    const items = buildOnboardingChecklist({
      numberConnected: true,
      approvedTemplateCount: 1,
      optInCount: 50,
      broadcastCount: 1,
    });
    expect(items.find((i) => i.key === 'offer_set')).toMatchObject({ done: false, comingSoon: true });
    expect(items.find((i) => i.key === 'qr_downloaded')).toMatchObject({ done: false, comingSoon: true });
  });
});

describe('loadOnboardingChecklistSignals', () => {
  it('numberConnected is true for an uppercase CONNECTED status (Meta\'s own casing)', async () => {
    const db = fakeDb({ data: { status: 'CONNECTED', waba_id: null }, error: null });
    const signals = await loadOnboardingChecklistSignals(db, 'biz-A', 'user-1');
    expect(signals.numberConnected).toBe(true);
  });

  it('numberConnected is true for a lowercase connected status (manual-connect casing)', async () => {
    const db = fakeDb({ data: { status: 'connected', waba_id: null }, error: null });
    const signals = await loadOnboardingChecklistSignals(db, 'biz-A', 'user-1');
    expect(signals.numberConnected).toBe(true);
  });

  it('numberConnected is false when there is no default whatsapp_accounts row', async () => {
    const db = fakeDb({ data: null, error: null });
    const signals = await loadOnboardingChecklistSignals(db, 'biz-A', 'user-1');
    expect(signals.numberConnected).toBe(false);
  });

  it('numberConnected is false for a disconnected account', async () => {
    const db = fakeDb({ data: { status: 'disconnected', waba_id: null }, error: null });
    const signals = await loadOnboardingChecklistSignals(db, 'biz-A', 'user-1');
    expect(signals.numberConnected).toBe(false);
  });
});
