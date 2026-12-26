import { describe, it, expect } from 'vitest';
import { buildOnboardingShareMessage } from './share-onboarding-message';

describe('buildOnboardingShareMessage', () => {
  it('includes the login link, owner name, business name, and both languages', () => {
    const msg = buildOnboardingShareMessage({
      businessName: 'Chennai Silks',
      ownerName: 'Ravi',
      loginUrl: 'https://app.watnest.tech/login',
    });
    expect(msg).toContain('Ravi');
    expect(msg).toContain('Chennai Silks');
    expect(msg).toContain('https://app.watnest.tech/login');
    expect(msg).toContain('2FA');
    expect(msg).toContain('இரு-படி சரிபார்ப்பு');
  });
});
