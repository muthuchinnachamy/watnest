/**
 * Read-only backup of the CURRENT (dev/demo) WhatsApp Cloud API setup
 * — run this BEFORE touching the Meta app/WABA config for the
 * production cutover, so there's a restorable snapshot if anything
 * on the Meta side gets changed or reset along the way.
 *
 *   npx tsx scripts/backup-whatsapp-setup.ts [--business <id>]
 *
 * Writes everything under backups/whatsapp-setup/<timestamp>/
 * (gitignored — never committed):
 *   - env.local.copy        raw copy of .env.local (all secrets)
 *   - db-snapshot.json      whatsapp_config / whatsapp_accounts /
 *                           consent_settings rows, as stored (token
 *                           columns stay encrypted ciphertext)
 *   - meta-live-snapshot.json  live read from the Graph API: phone
 *                           number fields, WABA fields, subscribed
 *                           apps, message templates, funding — the
 *                           account state that only exists on Meta's
 *                           side today
 *   - README.txt            what's in here and how to read it back
 *
 * Every Meta call here is a GET — nothing is written to Meta or to
 * the DB. Never prints a token/secret to the console — only masked
 * previews; the real values go to env.local.copy on disk only.
 */
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { loadEnvLocal, mask, metaGet, metaErrorMessage } from './lib/meta-client';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

loadEnvLocal();

function parseArgs(argv: string[]): { business?: string } {
  const idx = argv.indexOf('--business');
  return { business: idx !== -1 ? argv[idx + 1] : process.env.DEMO_BUSINESS_ID };
}

async function main(): Promise<void> {
  const { business } = parseArgs(process.argv.slice(2));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = resolve(REPO_ROOT, 'backups', 'whatsapp-setup', stamp);
  mkdirSync(outDir, { recursive: true });

  // ------------------------------------------------------------
  // 1. .env.local — the actual secrets (app secret, system token,
  //    encryption key, verify token). Copied as-is; never printed.
  // ------------------------------------------------------------
  const envPath = resolve(REPO_ROOT, '.env.local');
  if (existsSync(envPath)) {
    copyFileSync(envPath, resolve(outDir, 'env.local.copy'));
    console.log('✓ .env.local copied');
  } else {
    console.warn('⚠ .env.local not found — skipped.');
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    console.error('✗ NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set — cannot read DB/Meta state.');
    process.exitCode = 1;
    return;
  }
  const db = createClient(supabaseUrl, serviceKey);

  // ------------------------------------------------------------
  // 2. DB rows — as stored. Token/verify-token columns stay
  //    encrypted ciphertext (only decryptable together with the
  //    ENCRYPTION_KEY in env.local.copy above).
  // ------------------------------------------------------------
  const [
    { data: whatsappConfig, error: whatsappConfigErr },
    { data: whatsappAccounts, error: whatsappAccountsErr },
    { data: consentSettings, error: consentSettingsErr },
  ] = await Promise.all([
    db.from('whatsapp_config').select('*'),
    db.from('whatsapp_accounts').select('*'),
    db.from('consent_settings').select('*'),
  ]);

  // Surface a query failure loudly (e.g. the project is paused/
  // hibernating) instead of silently writing an empty backup that
  // looks successful but captured nothing.
  for (const [label, err] of [
    ['whatsapp_config', whatsappConfigErr],
    ['whatsapp_accounts', whatsappAccountsErr],
    ['consent_settings', consentSettingsErr],
  ] as const) {
    if (err) {
      console.error(`✗ Could not read ${label}: ${err.message.slice(0, 300)}`);
    }
  }
  if (whatsappConfigErr || whatsappAccountsErr || consentSettingsErr) {
    console.error('✗ Aborting — fix DB connectivity (check the Supabase project is active) and re-run.');
    process.exitCode = 1;
    return;
  }

  writeFileSync(
    resolve(outDir, 'db-snapshot.json'),
    JSON.stringify({ whatsapp_config: whatsappConfig ?? [], whatsapp_accounts: whatsappAccounts ?? [], consent_settings: consentSettings ?? [] }, null, 2),
  );
  console.log(
    `✓ DB snapshot: ${whatsappConfig?.length ?? 0} whatsapp_config, ${whatsappAccounts?.length ?? 0} whatsapp_accounts, ${consentSettings?.length ?? 0} consent_settings row(s)`,
  );

  // ------------------------------------------------------------
  // 3. Live Meta-side state — resolve the account the same way the
  //    app does (business, if given/DEMO_BUSINESS_ID set; else the
  //    most-recently-connected legacy whatsapp_config row).
  // ------------------------------------------------------------
  let phoneNumberId: string | undefined;
  let wabaId: string | undefined;
  let accessToken: string | undefined;

  if (business) {
    const { getWhatsAppClient } = await import('../src/lib/whatsapp/account-resolver');
    try {
      const client = await getWhatsAppClient(db, { businessId: business });
      phoneNumberId = client.phoneNumberId;
      wabaId = client.wabaId ?? undefined;
      accessToken = client.token;
      console.log(`✓ Resolved account via whatsapp_accounts (business=${business})`);
    } catch (e) {
      console.warn(`⚠ Could not resolve whatsapp_accounts for business=${business}: ${(e as Error).message}`);
    }
  }
  if (!accessToken) {
    const { decrypt } = await import('../src/lib/whatsapp/encryption');
    const row = (whatsappConfig ?? []).sort((a, b) => (b.connected_at ?? '').localeCompare(a.connected_at ?? ''))[0];
    if (row) {
      phoneNumberId = row.phone_number_id ?? undefined;
      wabaId = row.waba_id ?? undefined;
      try {
        accessToken = decrypt(row.access_token);
      } catch (e) {
        console.warn(`⚠ Could not decrypt whatsapp_config.access_token: ${(e as Error).message}`);
      }
    }
  }
  // Dev fallback (ALLOW_ENV_WHATSAPP_FALLBACK=true): this environment
  // has no whatsapp_config/whatsapp_accounts row at all — the real
  // send-path credentials are these META_* env vars, already captured
  // in env.local.copy above. Still resolve them here too so the live
  // Meta-side snapshot (phone/WABA/templates) isn't empty.
  if (!accessToken && process.env.META_ACCESS_TOKEN) {
    accessToken = process.env.META_ACCESS_TOKEN;
    phoneNumberId = phoneNumberId ?? process.env.META_PHONE_NUMBER_ID;
    wabaId = wabaId ?? process.env.META_WABA_ID;
    console.log('  (resolved via META_ACCESS_TOKEN/META_PHONE_NUMBER_ID/META_WABA_ID env fallback)');
  }

  console.log(`  phone_number_id: ${phoneNumberId ?? '(none)'}`);
  console.log(`  waba_id:         ${wabaId ?? '(none)'}`);
  console.log(`  access_token:    ${mask(accessToken)}`);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const metaSnapshot: Record<string, any> = { resolved: { phoneNumberId, wabaId }, fetchedAt: new Date().toISOString() };

  if (accessToken && phoneNumberId) {
    const phoneFields =
      'display_phone_number,verified_name,name_status,code_verification_status,quality_rating,messaging_limit_tier,platform_type,status';
    const phone = await metaGet(`/${phoneNumberId}?fields=${phoneFields}`, accessToken);
    metaSnapshot.phoneNumber = phone.ok ? phone.json : { error: metaErrorMessage(phone.json) };
    console.log(phone.ok ? '✓ Phone number details fetched' : `⚠ Phone number fetch failed: ${metaErrorMessage(phone.json)}`);
  } else {
    metaSnapshot.phoneNumber = { skipped: 'no phone_number_id/access_token' };
  }

  if (accessToken && wabaId) {
    const waba = await metaGet(`/${wabaId}?fields=name,account_review_status,business_verification_status,primary_funding_id`, accessToken);
    metaSnapshot.waba = waba.ok ? waba.json : { error: metaErrorMessage(waba.json) };
    console.log(waba.ok ? '✓ WABA details fetched' : `⚠ WABA fetch failed: ${metaErrorMessage(waba.json)}`);

    const subs = await metaGet(`/${wabaId}/subscribed_apps`, accessToken);
    metaSnapshot.subscribedApps = subs.ok ? subs.json?.data ?? [] : { error: metaErrorMessage(subs.json) };
    console.log(subs.ok ? `✓ Subscribed apps fetched (${(subs.json?.data ?? []).length})` : `⚠ Subscribed apps fetch failed: ${metaErrorMessage(subs.json)}`);

    const templates = await metaGet(`/${wabaId}/message_templates?fields=name,status,category,language,components&limit=200`, accessToken);
    metaSnapshot.messageTemplates = templates.ok ? templates.json?.data ?? [] : { error: metaErrorMessage(templates.json) };
    console.log(templates.ok ? `✓ Templates fetched (${(templates.json?.data ?? []).length})` : `⚠ Templates fetch failed: ${metaErrorMessage(templates.json)}`);
  } else {
    metaSnapshot.waba = { skipped: 'no waba_id/access_token' };
  }

  writeFileSync(resolve(outDir, 'meta-live-snapshot.json'), JSON.stringify(metaSnapshot, null, 2));

  writeFileSync(
    resolve(outDir, 'README.txt'),
    `WhatsApp setup backup — ${stamp}\n` +
      `Taken before changing the production Meta app/WABA configuration.\n\n` +
      `env.local.copy        — full .env.local at backup time (secrets included; local only, never commit).\n` +
      `db-snapshot.json      — whatsapp_config / whatsapp_accounts / consent_settings rows as stored.\n` +
      `meta-live-snapshot.json — live Graph API read of the phone number, WABA, subscribed apps, and templates\n` +
      `                        that existed on Meta's side at backup time.\n\n` +
      `To restore env vars: copy env.local.copy back to .env.local.\n` +
      `To restore DB rows: re-insert/update from db-snapshot.json via the Supabase SQL editor or a one-off script.\n` +
      `meta-live-snapshot.json is read-only reference — re-creating webhook subs/templates on Meta still needs\n` +
      `the same manual steps as the first setup (see docs/Phase0/M1-4_CONNECT_NUMBER.md).\n`,
  );

  console.log(`\nBackup written to ${outDir}`);
}

main().catch((e) => {
  console.error('Fatal error running backup-whatsapp-setup:', e);
  process.exitCode = 1;
});
