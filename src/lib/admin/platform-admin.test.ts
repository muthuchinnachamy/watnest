import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { isPlatformAdminEmail, getPlatformAdminEmails } from './platform-admin';

describe('isPlatformAdminEmail', () => {
  const ORIGINAL = process.env.PLATFORM_ADMIN_EMAILS;

  beforeEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = 'owner@watnest.tech, Admin@Watnest.tech';
  });

  afterEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL;
  });

  it('matches an exact email in the list', () => {
    expect(isPlatformAdminEmail('owner@watnest.tech')).toBe(true);
  });

  it('matches case-insensitively and ignores surrounding whitespace in the list', () => {
    expect(isPlatformAdminEmail('admin@watnest.tech')).toBe(true);
  });

  it('rejects an email not in the list', () => {
    expect(isPlatformAdminEmail('shop-owner@example.com')).toBe(false);
  });

  it('rejects null/undefined/empty email', () => {
    expect(isPlatformAdminEmail(null)).toBe(false);
    expect(isPlatformAdminEmail(undefined)).toBe(false);
    expect(isPlatformAdminEmail('')).toBe(false);
  });

  it('treats an unset env var as no admins', () => {
    delete process.env.PLATFORM_ADMIN_EMAILS;
    expect(isPlatformAdminEmail('owner@watnest.tech')).toBe(false);
    expect(getPlatformAdminEmails()).toEqual([]);
  });
});
