import { describe, it, expect } from 'vitest';
import { canAccessSettings, isOwner, isStaff } from './roles';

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
});
