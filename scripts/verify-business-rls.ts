/**
 * One-off verification (not part of `npm test` — no local Postgres/RLS
 * harness exists in this repo's CI): proves RLS isolation between two
 * businesses on `businesses` / `whatsapp_accounts_public`, and that the
 * token columns are genuinely unreadable even to an authenticated member.
 *
 * Creates two throwaway auth users + businesses via the service-role
 * client, signs in as each with the anon key, asserts cross-business
 * invisibility, then deletes everything it created. Safe to re-run.
 *
 *   npx tsx scripts/verify-business-rls.ts
 */
import { createClient } from '@supabase/supabase-js';
import { loadEnvLocal } from './lib/meta-client';

loadEnvLocal();

const PASS = '✓ PASS';
const FAIL = '✗ FAIL';
let anyFail = false;
function report(label: string, ok: boolean, detail: string): void {
  console.log(`${ok ? PASS : FAIL}  ${label} — ${detail}`);
  if (!ok) anyFail = true;
}

async function main(): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  const admin = createClient(url, serviceKey);

  const suffix = Date.now();
  const emailA = `rls-test-a-${suffix}@example.invalid`;
  const emailB = `rls-test-b-${suffix}@example.invalid`;
  const password = `Test-${suffix}-!Aa`;

  console.log('Creating two throwaway businesses + users...\n');

  const { data: bizA, error: bizAErr } = await admin.from('businesses').insert({ name: 'RLS Test Biz A' }).select('id').single();
  const { data: bizB, error: bizBErr } = await admin.from('businesses').insert({ name: 'RLS Test Biz B' }).select('id').single();
  if (bizAErr || bizBErr || !bizA || !bizB) {
    throw new Error(`Failed to create test businesses: ${bizAErr?.message ?? bizBErr?.message}`);
  }

  const { data: userA, error: userAErr } = await admin.auth.admin.createUser({ email: emailA, password, email_confirm: true });
  const { data: userB, error: userBErr } = await admin.auth.admin.createUser({ email: emailB, password, email_confirm: true });
  if (userAErr || userBErr || !userA.user || !userB.user) {
    throw new Error(`Failed to create test users: ${userAErr?.message ?? userBErr?.message}`);
  }

  await admin.from('business_users').insert([
    { business_id: bizA.id, user_id: userA.user.id, role: 'owner' },
    { business_id: bizB.id, user_id: userB.user.id, role: 'owner' },
  ]);

  await admin.from('whatsapp_accounts').insert([
    {
      business_id: bizA.id,
      phone_number_id: `rls-test-pnid-a-${suffix}`,
      token_source: 'platform_system_user',
      onboarding_type: 'manual',
      is_default: true,
    },
    {
      business_id: bizB.id,
      phone_number_id: `rls-test-pnid-b-${suffix}`,
      token_source: 'business',
      access_token_encrypted: 'fake-encrypted-value-should-never-be-readable',
      onboarding_type: 'manual',
      is_default: true,
    },
  ]);

  try {
    // --- Sign in as A, assert A sees only A's data ---
    const clientA = createClient(url, anonKey);
    const { error: signInAErr } = await clientA.auth.signInWithPassword({ email: emailA, password });
    if (signInAErr) throw new Error(`Sign-in as A failed: ${signInAErr.message}`);

    const { data: businessesSeenByA } = await clientA.from('businesses').select('id');
    const idsA = new Set((businessesSeenByA ?? []).map((b) => b.id));
    report(
      'businesses RLS isolation',
      idsA.has(bizA.id) && !idsA.has(bizB.id),
      `A sees ${idsA.size} business row(s); contains own=${idsA.has(bizA.id)}, contains other's=${idsA.has(bizB.id)}`,
    );

    const { data: accountsSeenByA } = await clientA.from('whatsapp_accounts_public').select('business_id');
    const accountBizIdsA = new Set((accountsSeenByA ?? []).map((a) => a.business_id));
    report(
      'whatsapp_accounts_public RLS isolation',
      accountBizIdsA.has(bizA.id) && !accountBizIdsA.has(bizB.id),
      `A sees ${accountBizIdsA.size} account(s); contains own=${accountBizIdsA.has(bizA.id)}, contains other's=${accountBizIdsA.has(bizB.id)}`,
    );

    // --- Column-level REVOKE: A must not be able to read the token column, even on their OWN row ---
    const { error: tokenColErr } = await clientA.from('whatsapp_accounts').select('access_token_encrypted').eq('business_id', bizA.id);
    report(
      'access_token_encrypted column REVOKEd from authenticated',
      Boolean(tokenColErr),
      tokenColErr ? `query rejected as expected: ${tokenColErr.message}` : 'query succeeded — REVOKE is NOT in effect, this is a real problem',
    );

    // --- Sign in as B, assert B sees only B's data (the reverse direction) ---
    const clientB = createClient(url, anonKey);
    const { error: signInBErr } = await clientB.auth.signInWithPassword({ email: emailB, password });
    if (signInBErr) throw new Error(`Sign-in as B failed: ${signInBErr.message}`);

    const { data: businessesSeenByB } = await clientB.from('businesses').select('id');
    const idsB = new Set((businessesSeenByB ?? []).map((b) => b.id));
    report(
      'businesses RLS isolation (reverse)',
      idsB.has(bizB.id) && !idsB.has(bizA.id),
      `B sees ${idsB.size} business row(s); contains own=${idsB.has(bizB.id)}, contains other's=${idsB.has(bizA.id)}`,
    );
  } finally {
    console.log('\nCleaning up...');
    await admin.from('businesses').delete().eq('id', bizA.id);
    await admin.from('businesses').delete().eq('id', bizB.id);
    await admin.auth.admin.deleteUser(userA.user.id);
    await admin.auth.admin.deleteUser(userB.user.id);
    console.log('Done — test businesses/accounts/users removed.');
  }

  console.log(`\n${anyFail ? 'Some checks FAILED.' : 'All checks passed.'}`);
  process.exitCode = anyFail ? 1 : 0;
}

main().catch((e) => {
  console.error('Fatal error running verify-business-rls:', e);
  process.exitCode = 1;
});
