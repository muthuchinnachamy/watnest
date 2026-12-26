import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { writeAuditLog } from './log';

function fakeDb(insertError: { message: string } | null = null) {
  const inserted: Record<string, unknown>[] = [];
  const db = {
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        inserted.push(row);
        return { error: insertError };
      },
    }),
  } as unknown as SupabaseClient;
  return { db, inserted };
}

describe('writeAuditLog', () => {
  it('maps actor fields onto the existing admin_user_id/admin_email columns plus the new ones', async () => {
    const { db, inserted } = fakeDb();
    await writeAuditLog(db, {
      actorUserId: 'user-1',
      actorEmail: 'owner@shop.test',
      actorRole: 'owner',
      action: 'member_invited',
      businessId: 'biz-1',
      targetType: 'business_users',
      targetId: 'member-1',
      metadata: { role: 'staff' },
    });
    expect(inserted).toEqual([
      {
        admin_user_id: 'user-1',
        admin_email: 'owner@shop.test',
        actor_user_id: 'user-1',
        actor_role: 'owner',
        action: 'member_invited',
        target_business_id: 'biz-1',
        target_type: 'business_users',
        target_id: 'member-1',
        metadata: { role: 'staff' },
        admin_only: false,
      },
    ]);
  });

  it('allows a system actor with no user/email', async () => {
    const { db, inserted } = fakeDb();
    await writeAuditLog(db, { actorUserId: null, actorEmail: null, actorRole: 'system', action: 'broadcast_sent', businessId: 'biz-1' });
    expect(inserted[0]).toMatchObject({ admin_user_id: null, admin_email: null, actor_role: 'system' });
  });

  it('never throws when the insert fails', async () => {
    const { db } = fakeDb({ message: 'db down' });
    await expect(
      writeAuditLog(db, { actorUserId: null, actorEmail: null, actorRole: 'system', action: 'x' }),
    ).resolves.toBeUndefined();
  });

  it('never throws when the db client itself throws', async () => {
    const db = { from: () => { throw new Error('network down'); } } as unknown as SupabaseClient;
    await expect(
      writeAuditLog(db, { actorUserId: null, actorEmail: null, actorRole: 'system', action: 'x' }),
    ).resolves.toBeUndefined();
  });
});
