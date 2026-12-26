import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cleanupOldAppErrors } from './cleanup';

function fakeDb(result: { error: { message: string } | null; count: number | null }) {
  return {
    from: () => ({
      delete: () => ({
        lt: async () => result,
      }),
    }),
  } as unknown as SupabaseClient;
}

describe('cleanupOldAppErrors', () => {
  it('returns the deleted count', async () => {
    const db = fakeDb({ error: null, count: 12 });
    await expect(cleanupOldAppErrors(db)).resolves.toEqual({ deleted: 12 });
  });

  it('defaults to 0 when count is null', async () => {
    const db = fakeDb({ error: null, count: null });
    await expect(cleanupOldAppErrors(db)).resolves.toEqual({ deleted: 0 });
  });

  it('throws with the db error message on failure', async () => {
    const db = fakeDb({ error: { message: 'connection reset' }, count: null });
    await expect(cleanupOldAppErrors(db)).rejects.toThrow(/connection reset/);
  });
});
