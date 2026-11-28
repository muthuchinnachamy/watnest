import { describe, it, expect } from 'vitest';
import { buildOnboardingChecklist } from './checklist';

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
