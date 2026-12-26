import { describe, it, expect } from 'vitest';
import { buildOnboardingChecklist, checklistProgressPercent, loadOnboardingChecklistSignals, type OnboardingChecklistSignals } from './checklist';

const BASE_SIGNALS: OnboardingChecklistSignals = {
  ownerInviteAccepted: false,
  numberConnected: false,
  approvedTemplateCount: 0,
  contactsCount: 0,
  qrDownloaded: false,
  broadcastCount: 0,
  staffCount: 0,
  overrides: {},
};

describe('buildOnboardingChecklist', () => {
  it('marks every item incomplete for a brand-new business', () => {
    const items = buildOnboardingChecklist(BASE_SIGNALS);
    expect(items.every((i) => !i.done)).toBe(true);
    expect(items).toHaveLength(8);
  });

  it('marks items done once their threshold is met', () => {
    const items = buildOnboardingChecklist({
      ownerInviteAccepted: true,
      numberConnected: true,
      approvedTemplateCount: 1,
      contactsCount: 10,
      qrDownloaded: true,
      broadcastCount: 1,
      staffCount: 1,
      overrides: {},
    });
    expect(items.find((i) => i.key === 'owner_invite_accepted')?.done).toBe(true);
    expect(items.find((i) => i.key === 'whatsapp_connected')?.done).toBe(true);
    expect(items.find((i) => i.key === 'templates_approved')?.done).toBe(true);
    expect(items.find((i) => i.key === 'contacts_imported')?.done).toBe(true);
    expect(items.find((i) => i.key === 'qr_downloaded')?.done).toBe(true);
    expect(items.find((i) => i.key === 'first_broadcast_sent')?.done).toBe(true);
    expect(items.find((i) => i.key === 'staff_added')?.done).toBe(true);
  });

  it('9 contacts is not yet 10', () => {
    const items = buildOnboardingChecklist({ ...BASE_SIGNALS, contactsCount: 9 });
    expect(items.find((i) => i.key === 'contacts_imported')?.done).toBe(false);
  });

  it('payment_method_added has no auto signal — only an override can tick it', () => {
    const items = buildOnboardingChecklist(BASE_SIGNALS);
    const item = items.find((i) => i.key === 'payment_method_added');
    expect(item?.done).toBe(false);
    expect(item?.manual).toBe(true);
  });

  it('an override wins over the auto-computed signal, with its note attached', () => {
    const items = buildOnboardingChecklist({
      ...BASE_SIGNALS,
      overrides: { payment_method_added: { done: true, note: 'Confirmed by phone' } },
    });
    const item = items.find((i) => i.key === 'payment_method_added');
    expect(item?.done).toBe(true);
    expect(item?.note).toBe('Confirmed by phone');
  });

  it('staff_added is optional', () => {
    const items = buildOnboardingChecklist(BASE_SIGNALS);
    expect(items.find((i) => i.key === 'staff_added')?.optional).toBe(true);
  });
});

describe('checklistProgressPercent', () => {
  it('excludes the optional staff_added item from the denominator', () => {
    const items = buildOnboardingChecklist({
      ownerInviteAccepted: true,
      numberConnected: true,
      approvedTemplateCount: 1,
      contactsCount: 10,
      qrDownloaded: true,
      broadcastCount: 1,
      staffCount: 0,
      overrides: { payment_method_added: { done: true, note: null } },
    });
    expect(checklistProgressPercent(items)).toBe(100);
  });

  it('is 0 for a brand-new business', () => {
    expect(checklistProgressPercent(buildOnboardingChecklist(BASE_SIGNALS))).toBe(0);
  });
});

function chainable(result: unknown) {
  const obj = {
    select: () => obj,
    eq: () => obj,
    limit: () => obj,
    maybeSingle: async () => result,
    then: (resolve: (v: unknown) => unknown) => resolve(result),
  };
  return obj;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fakeDb(overrides: Record<string, unknown> = {}): any {
  const defaults: Record<string, unknown> = {
    whatsapp_accounts: { data: null, error: null },
    businesses: { data: { qr_downloaded_at: null }, error: null },
    business_invites: { data: [], error: null },
    message_templates: { count: 0 },
    contacts: { count: 0 },
    broadcasts: { count: 0 },
    business_users: { count: 0 },
    business_checklist_overrides: { data: [], error: null },
  };
  const results = { ...defaults, ...overrides };
  return { from: (table: string) => chainable(results[table]) };
}

describe('loadOnboardingChecklistSignals', () => {
  it('numberConnected is true for an uppercase CONNECTED status (Meta\'s own casing)', async () => {
    const db = fakeDb({ whatsapp_accounts: { data: { status: 'CONNECTED', waba_id: null }, error: null } });
    const signals = await loadOnboardingChecklistSignals(db, 'biz-A');
    expect(signals.numberConnected).toBe(true);
  });

  it('numberConnected is false when there is no default whatsapp_accounts row', async () => {
    const db = fakeDb();
    const signals = await loadOnboardingChecklistSignals(db, 'biz-A');
    expect(signals.numberConnected).toBe(false);
  });

  it('ownerInviteAccepted is true when there is no invite row at all (pre-migration-026 business)', async () => {
    const db = fakeDb({ business_invites: { data: [], error: null } });
    const signals = await loadOnboardingChecklistSignals(db, 'biz-A');
    expect(signals.ownerInviteAccepted).toBe(true);
  });

  it('ownerInviteAccepted is false while the owner invite is still pending', async () => {
    const db = fakeDb({ business_invites: { data: [{ status: 'pending' }], error: null } });
    const signals = await loadOnboardingChecklistSignals(db, 'biz-A');
    expect(signals.ownerInviteAccepted).toBe(false);
  });

  it('maps business_checklist_overrides rows into the overrides map', async () => {
    const db = fakeDb({
      business_checklist_overrides: { data: [{ item_key: 'payment_method_added', done: true, note: 'paid' }], error: null },
    });
    const signals = await loadOnboardingChecklistSignals(db, 'biz-A');
    expect(signals.overrides.payment_method_added).toEqual({ done: true, note: 'paid' });
  });

  it('qrDownloaded reflects businesses.qr_downloaded_at', async () => {
    const db = fakeDb({ businesses: { data: { qr_downloaded_at: '2026-01-01T00:00:00Z' }, error: null } });
    const signals = await loadOnboardingChecklistSignals(db, 'biz-A');
    expect(signals.qrDownloaded).toBe(true);
  });
});
