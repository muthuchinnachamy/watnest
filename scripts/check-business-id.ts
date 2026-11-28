/**
 * M1-7 stage-gate check: reports how many rows in each of the 29
 * tables migration 033 added `business_id` to still have it NULL.
 * Migration 034 (business_id NOT NULL, drop the fallback triggers,
 * drop tenant_id) should only run once every count here is 0 —
 * that's the whole point of running this between the two migrations
 * rather than just trusting the backfill.
 *
 * Uses the service-role client (RLS-exempt) so counts reflect every
 * row across every business, not just one caller's.
 *
 *   npx tsx scripts/check-business-id.ts
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { loadEnvLocal } from './lib/meta-client';

loadEnvLocal();

const TABLES = [
  // direct (have user_id)
  'contacts',
  'tags',
  'custom_fields',
  'contact_notes',
  'conversations',
  'message_templates',
  'pipelines',
  'deals',
  'broadcasts',
  'automations',
  'automation_logs',
  'automation_pending_executions',
  'flows',
  'flow_runs',
  'contact_consent_events',
  'webhook_events',
  'consent_settings',
  'button_responses',
  'app_media',
  'contact_coupons',
  // derived (business_id copied from a parent row)
  'contact_tags',
  'contact_custom_values',
  'pipeline_stages',
  'messages',
  'message_reactions',
  'broadcast_recipients',
  'automation_steps',
  'flow_nodes',
  'flow_run_events',
] as const;

interface TableResult {
  table: string;
  total: number;
  nullBusinessId: number;
  error?: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function checkTable(db: SupabaseClient<any, any, any>, table: string): Promise<TableResult> {
  const { count: total, error: totalErr } = await db.from(table).select('*', { count: 'exact', head: true });
  if (totalErr) return { table, total: 0, nullBusinessId: 0, error: totalErr.message };

  const { count: nullCount, error: nullErr } = await db
    .from(table)
    .select('*', { count: 'exact', head: true })
    .is('business_id', null);
  if (nullErr) return { table, total: total ?? 0, nullBusinessId: 0, error: nullErr.message };

  return { table, total: total ?? 0, nullBusinessId: nullCount ?? 0 };
}

async function main(): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const db = createClient(url, serviceKey);

  const results = await Promise.all(TABLES.map((t) => checkTable(db, t)));

  const nameWidth = Math.max(...results.map((r) => r.table.length), 'table'.length);
  const pad = (s: string, w: number) => s + ' '.repeat(Math.max(0, w - s.length));

  console.log('\nbusiness_id backfill check (migration 033)');
  console.log('='.repeat(70));
  console.log(`${pad('table', nameWidth)}  total   null business_id`);
  console.log('-'.repeat(70));

  let anyNull = false;
  let anyError = false;
  for (const r of results) {
    if (r.error) {
      anyError = true;
      console.log(`${pad(r.table, nameWidth)}  ERROR   ${r.error}`);
      continue;
    }
    if (r.nullBusinessId > 0) anyNull = true;
    const icon = r.nullBusinessId > 0 ? '✗' : '✓';
    console.log(`${pad(r.table, nameWidth)}  ${String(r.total).padStart(5)}   ${icon} ${r.nullBusinessId}`);
  }

  console.log('');
  if (anyError) {
    console.log('✗ One or more tables could not be checked — see errors above.');
  } else if (anyNull) {
    console.log('✗ Some tables still have rows with a null business_id — do not run migration 034 yet.');
  } else {
    console.log('✓ Every table has business_id set on every row — safe to proceed to migration 034.');
  }

  process.exitCode = anyError || anyNull ? 1 : 0;
}

main().catch((e) => {
  console.error('Fatal error running check-business-id:', e);
  process.exitCode = 1;
});
