import { describe, it, expect } from 'vitest';
import { canAccessSettings, isOwner, isStaff, countOwners } from './roles';

function fakeDb(ownerCount: number) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: async () => ({ count: ownerCount, error: null }),
        }),
      }),
    }),
  } as never;
}

describe('business role helpers', () => {
  it('only owner can access settings', () => {
    expect(canAccessSettings('owner')).toBe(true);
    expect(canAccessSettings('staff')).toBe(false);
    expect(canAccessSettings(null)).toBe(false);
    expect(canAccessSettings(undefined)).toBe(false);
  });

  it('isOwner/isStaff classify roles exclusively', () => {
    expect(isOwner('owner')).toBe(true);
    expect(isOwner('staff')).toBe(false);
    expect(isStaff('staff')).toBe(true);
    expect(isStaff('owner')).toBe(false);
  });

  it('countOwners returns the business_users owner-role count', async () => {
    expect(await countOwners(fakeDb(2), 'biz-1')).toBe(2);
    expect(await countOwners(fakeDb(0), 'biz-1')).toBe(0);
  });
});
