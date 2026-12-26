import { describe, it, expect } from 'vitest';
import { buildOnboardingShareMessage } from './share-onboarding-message';

describe('buildOnboardingShareMessage', () => {
  it('coexistence: includes the 7-day and WhatsApp PIN checklist, not Facebook 2FA-off', () => {
    const msg = buildOnboardingShareMessage({
      businessName: 'Chennai Silks',
      ownerName: 'Ravi',
      loginUrl: 'https://app.watnest.tech/login',
      connectionType: 'coexistence',
    });
    expect(msg).toContain('Ravi');
    expect(msg).toContain('Chennai Silks');
    expect(msg).toContain('https://app.watnest.tech/login');
    expect(msg).toContain('Check your email for the Watnest invite');
    expect(msg).toContain('WhatsApp Business app used on this number for 7+ days');
    expect(msg).toContain('Turn OFF the Two-step verification PIN in the WhatsApp Business app');
    expect(msg).toContain('Add a payment card in WhatsApp Manager');
    expect(msg).not.toContain('Facebook login (you can turn it back on after)');
    expect(msg).not.toMatch(/turn off.*facebook/i);
    expect(msg).toContain('WhatsApp Business ஆப்');
    expect(msg).toContain('Two-step verification PIN');
  });

  it('api_only: swaps the checklist for a fresh SIM, no 7-day or PIN lines', () => {
    const msg = buildOnboardingShareMessage({
      businessName: 'Chennai Silks',
      ownerName: 'Ravi',
      loginUrl: 'https://app.watnest.tech/login',
      connectionType: 'api_only',
    });
    expect(msg).toContain('A new SIM/number that is NOT on any WhatsApp app');
    expect(msg).not.toContain('7+ days');
    expect(msg).not.toContain('Two-step verification PIN in the WhatsApp Business app');
    expect(msg).toContain('எந்த WhatsApp ஆப்பிலும் இல்லாத ஒரு புதிய சிம்');
  });
});
