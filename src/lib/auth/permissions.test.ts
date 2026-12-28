import { describe, it, expect } from 'vitest';
import { can, ACTIONS, type BusinessRole } from './permissions';

const ROLES: BusinessRole[] = ['owner', 'manager', 'staff'];

/**
 * The matrix itself, spelled out once here — independent of
 * permissions.ts's own internals — so a change to the production
 * matrix has to be a deliberate, reviewable edit to this table too,
 * not just a passing test by construction.
 */
const EXPECTED: Record<BusinessRole, ReadonlySet<string>> = {
  owner: new Set(ACTIONS),
  manager: new Set(
    ACTIONS.filter((a) => !['billing.manage', 'whatsapp.connect', 'team.manage_all'].includes(a)),
  ),
  staff: new Set(['inbox.reply', 'contacts.view', 'contacts.write', 'broadcasts.create_draft', 'coupons.redeem']),
};

describe('can() — RBAC v2 matrix', () => {
  for (const role of ROLES) {
    for (const action of ACTIONS) {
      if (action === 'inbox.view_all') continue; // covered separately below
      it(`${role} × ${action} = ${EXPECTED[role].has(action)}`, () => {
        expect(can(role, action)).toBe(EXPECTED[role].has(action));
      });
    }
  }

  it('unknown/null role can do nothing', () => {
    for (const action of ACTIONS) {
      expect(can(null, action)).toBe(false);
      expect(can(undefined, action)).toBe(false);
    }
  });

  describe('inbox.view_all', () => {
    it('owner and manager always see all conversations, regardless of the business setting', () => {
      expect(can('owner', 'inbox.view_all', { staffSeeAllChats: false })).toBe(true);
      expect(can('manager', 'inbox.view_all', { staffSeeAllChats: false })).toBe(true);
    });

    it('staff sees all conversations by default (no options passed — matches the column default)', () => {
      expect(can('staff', 'inbox.view_all')).toBe(true);
    });

    it('staff loses it when the business turns staffSeeAllChats off', () => {
      expect(can('staff', 'inbox.view_all', { staffSeeAllChats: false })).toBe(false);
      expect(can('staff', 'inbox.view_all', { staffSeeAllChats: true })).toBe(true);
    });
  });
});
