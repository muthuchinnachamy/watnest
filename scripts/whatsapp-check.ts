/**
 * Read-only end-to-end check of the WhatsApp Cloud API setup.
 *
 *   npx tsx scripts/whatsapp-check.ts                 # legacy single-config mode
 *   npx tsx scripts/whatsapp-check.ts --business <id>  # Phase 1: one business's default account
 *   npx tsx scripts/whatsapp-check.ts --all            # Phase 1: every whatsapp_accounts row
 *
 * Every Meta call here is a GET — nothing in Meta or in our own DB is
 * ever written.
 *
 * No flags (default, unchanged for backward compatibility): reads the
 * `whatsapp_config` row (most recently connected, if more than one),
 * decrypted the same way the app does, falling back per-field to
 * META_PHONE_NUMBER_ID / META_WABA_ID / META_ACCESS_TOKEN env vars.
 *
 * --business / --all (Phase 1): resolves through
 * src/lib/whatsapp/account-resolver.ts's getWhatsAppClient, the same
 * function every send path uses — never a direct whatsapp_accounts
 * query of its own. Prints one table per account.
 *
 * Never prints the access token, app secret, or webhook verify
 * token — only masked previews.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { loadEnvLocal, mask, metaGet, metaErrorMessage } from './lib/meta-client';

loadEnvLocal();

const EXPECTED_PHONE_DIGITS = '918925657072'; // +91 89256 57072
const EXPECTED_TEMPLATES = ['offer_image_v1', 'offer_image_ta_v1', 'new_arrivals_v1', 'site_visit_v1'];

type Status = 'PASS' | 'FAIL' | 'WARN' | 'SKIP';

interface Row {
  check: string;
  status: Status;
  detail: string;
  fix: string;
}

function parseArgs(argv: string[]): { business?: string; all: boolean } {
  const businessIdx = argv.indexOf('--business');
  const business = businessIdx !== -1 ? argv[businessIdx + 1] : undefined;
  return { business, all: argv.includes('--all') };
}

/**
 * Resolves an account's own verify_token for the webhook self-test.
 * verify_token isn't modeled per-account yet (it's a per-app webhook-
 * URL secret in Meta, not per-phone-number) — stays on whatsapp_config
 * regardless of which account is being checked, same as the legacy path.
 */
async function resolveVerifyToken(db: SupabaseClient | null): Promise<string | undefined> {
  if (!db) return undefined;
  const { decrypt } = await import('../src/lib/whatsapp/encryption');
  try {
    const { data: configs } = await db.from('whatsapp_config').select('verify_token').not('verify_token', 'is', null);
    for (const c of configs ?? []) {
      try {
        return decrypt(c.verify_token as string);
      } catch {
        // wrong-key/malformed row — keep checking others
      }
    }
  } catch {
    // best-effort — webhook check just reports SKIP below
  }
  return undefined;
}

/** Runs all 6 checks for one already-resolved account, returning its
 *  own row set (not the legacy global one) so --all can print one
 *  table per account without cross-contaminating results. */
async function runChecksForAccount(
  configSource: string,
  phoneNumberId: string | undefined,
  wabaId: string | undefined,
  accessToken: string | undefined,
  verifyToken: string | undefined,
): Promise<Row[]> {
  const rows: Row[] = [];
  function record(check: string, status: Status, detail: string, fix = ''): void {
    rows.push({ check, status, detail, fix });
  }

  console.log('Resolved config');
  console.log('───────────────');
  console.log(`source:          ${configSource}`);
  console.log(`phone_number_id: ${phoneNumberId ?? '(none)'}`);
  console.log(`waba_id:         ${wabaId ?? '(none)'}`);
  console.log(`access_token:    ${mask(accessToken)}`);
  console.log(`verify_token:    ${mask(verifyToken)}`);
  console.log('');


  // ============================================================
  // 1. Token
  // ============================================================
  if (!accessToken) {
    record('Token', 'FAIL', 'No access token in whatsapp_config or META_ACCESS_TOKEN.', 'Connect WhatsApp in Settings, or set META_ACCESS_TOKEN.');
  } else {
    const me = await metaGet('/me?fields=id,name', accessToken);
    record(
      'Token: valid',
      me.ok ? 'PASS' : 'FAIL',
      me.ok ? `GET /me OK — id=${me.json?.id}, name=${me.json?.name ?? '(n/a)'}` : `GET /me failed: ${me.status} ${metaErrorMessage(me.json)}`,
      me.ok ? '' : 'Token is invalid/expired — reconnect WhatsApp in Settings.',
    );

    // /debug_token self-inspection. Needs an "inspecting" token with
    // enough privilege — some token types can inspect themselves
    // (common for System User tokens), others need an app token we
    // don't have on hand (no app id is stored anywhere in this app).
    // Treated as SKIP, not FAIL, on rejection rather than assume a
    // broken token when it might just be an unsupported combination.
    const debug = await metaGet(`/debug_token?input_token=${encodeURIComponent(accessToken)}`, accessToken);
    if (debug.ok && debug.json?.data) {
      const d = debug.json.data;
      const expiresAt =
        d.expires_at === 0 ? 'never (permanent token)' : d.expires_at ? new Date(d.expires_at * 1000).toISOString() : 'unknown';
      const flatScopes: string[] = d.scopes ?? [];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const granularScopes: string[] = (d.granular_scopes ?? []).map((g: any) => g.scope);
      const allScopes = [...new Set([...flatScopes, ...granularScopes])];
      const hasMessaging = allScopes.includes('whatsapp_business_messaging');
      const hasManagement = allScopes.includes('whatsapp_business_management');

      record(
        'Token: expiry',
        d.expires_at === 0 ? 'PASS' : 'WARN',
        `type=${d.type ?? 'unknown'}, expires=${expiresAt}`,
        d.expires_at === 0 ? '' : 'Temporary (~24h) token — fine for dev, use a permanent System User token in production.',
      );
      record(
        'Token: scopes',
        hasMessaging && hasManagement ? 'PASS' : 'FAIL',
        `whatsapp_business_messaging=${hasMessaging}, whatsapp_business_management=${hasManagement}. All: ${allScopes.join(', ') || '(none returned)'}`,
        hasMessaging && hasManagement ? '' : 'Re-generate the token with both whatsapp_business_messaging and whatsapp_business_management permissions.',
      );
    } else {
      record(
        'Token: expiry/scopes',
        'SKIP',
        `GET /debug_token not usable with this token: ${debug.status} ${metaErrorMessage(debug.json)}`,
        'Inspect manually: Meta for Developers → Tools → Access Token Debugger.',
      );
    }
  }

  // ============================================================
  // 2. Phone number
  // ============================================================
  if (!phoneNumberId || !accessToken) {
    record('Phone number', 'SKIP', 'No phone_number_id / access token available.');
  } else {
    const fields =
      'display_phone_number,verified_name,name_status,code_verification_status,quality_rating,messaging_limit_tier,platform_type,status';
    const res = await metaGet(`/${phoneNumberId}?fields=${fields}`, accessToken);
    if (!res.ok) {
      record('Phone number', 'FAIL', `GET /{phone_number_id} failed: ${res.status} ${metaErrorMessage(res.json)}`, 'Check phone_number_id is correct and the token has whatsapp_business_management.');
    } else {
      const p = res.json;
      const digits = String(p.display_phone_number ?? '').replace(/\D/g, '');
      const numberMatches = digits === EXPECTED_PHONE_DIGITS;
      record(
        'Phone: number matches',
        numberMatches ? 'PASS' : 'FAIL',
        `display_phone_number=${p.display_phone_number} (expected +91 89256 57072)`,
        numberMatches ? '' : 'whatsapp_config.phone_number_id points at a different number than expected.',
      );
      record('Phone: status', p.status === 'CONNECTED' ? 'PASS' : 'FAIL', `status=${p.status}`, p.status === 'CONNECTED' ? '' : 'Reconnect the number in Meta Business Manager → WhatsApp Manager.');
      record(
        'Phone: name approved',
        p.name_status === 'APPROVED' ? 'PASS' : 'WARN',
        `name_status=${p.name_status}, verified_name=${p.verified_name ?? '(n/a)'}`,
        p.name_status === 'APPROVED' ? '' : 'Submit/await display-name approval in Meta Business Manager.',
      );
      record('Phone: platform', p.platform_type === 'CLOUD_API' ? 'PASS' : 'WARN', `platform_type=${p.platform_type}`, p.platform_type === 'CLOUD_API' ? '' : 'Expected Cloud API, not On-Premise/On-Prem.');
      record('Phone: code verification', p.code_verification_status === 'VERIFIED' ? 'PASS' : 'WARN', `code_verification_status=${p.code_verification_status}`, p.code_verification_status === 'VERIFIED' ? '' : 'Complete phone verification in Meta Business Manager.');
      record('Phone: quality/limit', 'PASS', `quality_rating=${p.quality_rating ?? 'n/a'}, messaging_limit_tier=${p.messaging_limit_tier ?? 'n/a'}`);
    }
  }

  // ============================================================
  // 3. WABA + subscribed apps
  // ============================================================
  if (!wabaId || !accessToken) {
    record('WABA', 'SKIP', 'No waba_id / access token available.');
  } else {
    let waba = (await metaGet(`/${wabaId}?fields=name,account_review_status,business_verification_status`, accessToken));
    if (!waba.ok) {
      // business_verification_status isn't a field every WABA/token
      // combination can read — retry with just the fields every WABA
      // supports before giving up.
      waba = await metaGet(`/${wabaId}?fields=name,account_review_status`, accessToken);
    }
    if (!waba.ok) {
      record('WABA: details', 'FAIL', `GET /{waba_id} failed: ${waba.status} ${metaErrorMessage(waba.json)}`, 'Check waba_id and token permissions (whatsapp_business_management).');
    } else {
      const w = waba.json;
      record(
        'WABA: account review',
        w.account_review_status === 'APPROVED' ? 'PASS' : 'WARN',
        `name=${w.name}, account_review_status=${w.account_review_status}, business_verification_status=${w.business_verification_status ?? 'n/a (not returned)'}`,
        w.account_review_status === 'APPROVED' ? '' : 'Check WABA review status in Meta Business Manager.',
      );
    }

    const subs = await metaGet(`/${wabaId}/subscribed_apps`, accessToken);
    if (!subs.ok) {
      record('WABA: webhook app subscription', 'FAIL', `GET /{waba_id}/subscribed_apps failed: ${subs.status} ${metaErrorMessage(subs.json)}`, 'Subscribe your Meta app to this WABA for webhooks.');
    } else {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const apps: any[] = subs.json?.data ?? [];
      record(
        'WABA: webhook app subscription',
        apps.length > 0 ? 'PASS' : 'FAIL',
        apps.length > 0 ? `${apps.length} app(s) subscribed: ${apps.map((a) => a.whatsapp_business_api_data?.name ?? a.id).join(', ')}` : 'No app subscribed to this WABA.',
        apps.length > 0 ? '' : 'Meta App Dashboard → WhatsApp → Configuration → subscribe the app and enable the "messages" webhook field for this WABA.',
      );
    }
  }

  // ============================================================
  // 4. Templates
  // ============================================================
  if (!wabaId || !accessToken) {
    record('Templates', 'SKIP', 'No waba_id / access token available.');
  } else {
    const res = await metaGet(`/${wabaId}/message_templates?fields=name,status,category,language,components&limit=100`, accessToken);
    if (!res.ok) {
      record('Templates: list', 'FAIL', `GET /{waba_id}/message_templates failed: ${res.status} ${metaErrorMessage(res.json)}`, 'Check token has whatsapp_business_management.');
    } else {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const templates: any[] = res.json?.data ?? [];
      record(
        'Templates: list',
        'PASS',
        `${templates.length} template(s): ${templates.map((t) => `${t.name}[${t.language}](${t.status})`).join(', ') || '(none)'}`,
      );

      for (const name of EXPECTED_TEMPLATES) {
        const matches = templates.filter((t) => t.name === name);
        if (matches.length === 0) {
          record(`Template: ${name}`, 'FAIL', 'Not found in this WABA.', 'Create/submit this template in WhatsApp Manager → Message Templates.');
          continue;
        }
        for (const t of matches) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const components: any[] = t.components ?? [];
          const header = components.find((c) => c.type === 'HEADER');
          const buttonsComp = components.find((c) => c.type === 'BUTTONS');
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const hasQuickReply = (buttonsComp?.buttons ?? []).some((b: any) => b.type === 'QUICK_REPLY');

          const issues: string[] = [];
          if (t.status !== 'APPROVED') issues.push(`status=${t.status} (expected APPROVED)`);
          if (t.category !== 'MARKETING') issues.push(`category=${t.category} (expected MARKETING)`);
          if (header?.format !== 'IMAGE') issues.push(`header=${header?.format ?? 'none'} (expected IMAGE)`);
          if (!hasQuickReply) issues.push('no QUICK_REPLY button found');

          record(
            `Template: ${name} [${t.language}]`,
            issues.length === 0 ? 'PASS' : 'WARN',
            issues.length === 0 ? 'status=APPROVED, category=MARKETING, header=IMAGE, quick-reply button present' : issues.join('; '),
            issues.length === 0 ? '' : 'Review/resubmit the template in WhatsApp Manager.',
          );
        }
      }
    }
  }

  // ============================================================
  // 5. Webhook
  // ============================================================
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://wacrm.tech').replace(/\/+$/, '');
  const webhookUrl = `${siteUrl}/api/whatsapp/webhook`;
  record('Webhook: expected URL', 'PASS', webhookUrl, 'Set this exact URL as the webhook callback in Meta App Dashboard → WhatsApp → Configuration.');

  // This app has no static "verify token env var" — verify_token is
  // stored per-account, encrypted, in whatsapp_config (see the GET
  // handler in src/app/api/whatsapp/webhook/route.ts). Reported
  // against that reality rather than a env var that doesn't exist.
  record(
    'Webhook: verify token configured',
    verifyToken ? 'PASS' : 'FAIL',
    verifyToken
      ? `Stored encrypted on whatsapp_config.verify_token (masked: ${mask(verifyToken)}). No separate env var — this app checks the incoming hub.verify_token against every account's decrypted value.`
      : 'whatsapp_config.verify_token is unset/undecryptable, and no fallback is configured.',
    verifyToken ? '' : 'Set a verify token in Settings → WhatsApp Config, then use the SAME value in Meta App Dashboard webhook setup.',
  );

  if (verifyToken) {
    const testUrl = `${webhookUrl}?hub.mode=subscribe&hub.challenge=123&hub.verify_token=${encodeURIComponent(verifyToken)}`;
    try {
      const res = await fetch(testUrl, { signal: AbortSignal.timeout(5000) });
      const text = (await res.text()).trim();
      const passed = res.ok && text === '123';
      record(
        'Webhook: self-test (hub.challenge)',
        passed ? 'PASS' : 'FAIL',
        `GET ${webhookUrl}?hub.mode=subscribe&hub.challenge=123&hub.verify_token=${mask(verifyToken)} -> ${res.status}, body="${text.slice(0, 80)}"`,
        passed ? '' : 'Confirm the server is running and reachable at NEXT_PUBLIC_SITE_URL, and that the verify_token actually matches what was decrypted above.',
      );
    } catch (e) {
      record(
        'Webhook: self-test (hub.challenge)',
        'FAIL',
        `Could not reach ${webhookUrl}: ${(e as Error).message}`,
        'Is the server running (npm run dev, or the deployed instance)? Check NEXT_PUBLIC_SITE_URL points at a reachable host.',
      );
    }
  } else {
    record('Webhook: self-test (hub.challenge)', 'SKIP', 'No verify token available to simulate the Meta handshake.');
  }

  // ============================================================
  // 6. Payment / funding
  // ============================================================
  if (!wabaId || !accessToken) {
    record('Payment method', 'SKIP', 'No waba_id / access token available.');
  } else {
    const res = await metaGet(`/${wabaId}?fields=primary_funding_id`, accessToken);
    if (!res.ok) {
      record(
        'Payment: method attached',
        'WARN',
        `GET primary_funding_id failed: ${res.status} ${metaErrorMessage(res.json)} — this field often needs Business Manager-admin-level access.`,
        'Check directly in Meta Business Manager → Billing.',
      );
    } else {
      const hasFunding = Boolean(res.json?.primary_funding_id);
      record(
        'Payment: method attached',
        hasFunding ? 'PASS' : 'WARN',
        hasFunding ? `primary_funding_id present (${mask(String(res.json.primary_funding_id))})` : 'No primary_funding_id returned.',
        hasFunding ? '' : 'Add a payment method in Meta Business Manager → Billing — required to send MARKETING templates at scale.',
      );
    }
  }

  return rows;
}

function printTable(data: Row[]): void {
  const checkWidth = Math.max(...data.map((r) => r.check.length), 'Check'.length);
  const statusWidth = 6;

  const pad = (s: string, w: number) => s + ' '.repeat(Math.max(0, w - s.length));

  console.log('\nWhatsApp Cloud API — end-to-end check');
  console.log('='.repeat(40));
  console.log(`${pad('Check', checkWidth)}  ${pad('Status', statusWidth)}  Detail · How to fix`);
  console.log('-'.repeat(checkWidth + statusWidth + 40));
  for (const r of data) {
    const icon = r.status === 'PASS' ? '✓' : r.status === 'FAIL' ? '✗' : r.status === 'WARN' ? '!' : '-';
    const line1 = `${pad(r.check, checkWidth)}  ${pad(`${icon} ${r.status}`, statusWidth)}  ${r.detail}`;
    console.log(line1);
    if (r.fix) {
      console.log(`${pad('', checkWidth)}  ${pad('', statusWidth)}  → fix: ${r.fix}`);
    }
  }
}

interface Resolved {
  configSource: string;
  phoneNumberId?: string;
  wabaId?: string;
  accessToken?: string;
  verifyToken?: string;
}

/** Legacy (no-flags) resolution — unchanged from before Phase 1: DB
 *  first (the app's real source of truth), env vars filling in
 *  anything the DB didn't have. */
async function resolveLegacyConfig(): Promise<Resolved> {
  let phoneNumberId: string | undefined;
  let wabaId: string | undefined;
  let accessToken: string | undefined;
  let verifyToken: string | undefined;
  let configSource = 'none found';

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  // Imported dynamically, and only after loadEnvLocal() has run —
  // encryption.ts reads ENCRYPTION_KEY from process.env at MODULE
  // load time, and a static top-level `import` would be hoisted
  // above loadEnvLocal(), capturing it before .env.local is read.
  const { decrypt } = await import('../src/lib/whatsapp/encryption');

  if (supabaseUrl && serviceKey) {
    try {
      const db = createClient(supabaseUrl, serviceKey);
      const { data: configs, error } = await db
        .from('whatsapp_config')
        .select('*')
        .order('connected_at', { ascending: false, nullsFirst: false });
      if (error) throw error;

      if (configs && configs.length > 0) {
        if (configs.length > 1) {
          console.warn(
            `⚠ ${configs.length} whatsapp_config rows found — using the most recently connected (user_id=${configs[0].user_id}).\n`,
          );
        }
        const config = configs[0];
        phoneNumberId = config.phone_number_id ?? undefined;
        wabaId = config.waba_id ?? undefined;
        configSource = `whatsapp_config (user_id=${config.user_id}, status=${config.status})`;

        try {
          accessToken = decrypt(config.access_token);
        } catch (e) {
          console.warn(`⚠ Found a whatsapp_config row but could not decrypt access_token: ${(e as Error).message}\n`);
        }
        if (config.verify_token) {
          try {
            verifyToken = decrypt(config.verify_token);
          } catch {
            // Reported implicitly by the webhook verify-token check.
          }
        }
      }
    } catch (e) {
      console.warn(`⚠ Could not read whatsapp_config from Supabase: ${(e as Error).message}\n`);
    }
  } else {
    console.warn('⚠ NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set — skipping DB lookup.\n');
  }

  if (!phoneNumberId && process.env.META_PHONE_NUMBER_ID) {
    phoneNumberId = process.env.META_PHONE_NUMBER_ID;
    configSource += configSource === 'none found' ? 'env: META_PHONE_NUMBER_ID' : ' + env: META_PHONE_NUMBER_ID';
  }
  if (!wabaId && process.env.META_WABA_ID) {
    wabaId = process.env.META_WABA_ID;
    configSource += configSource === 'none found' ? 'env: META_WABA_ID' : ' + env: META_WABA_ID';
  }
  if (!accessToken && process.env.META_ACCESS_TOKEN) {
    accessToken = process.env.META_ACCESS_TOKEN;
    configSource += configSource === 'none found' ? 'env: META_ACCESS_TOKEN' : ' + env: META_ACCESS_TOKEN';
  }

  return { configSource, phoneNumberId, wabaId, accessToken, verifyToken };
}

/** Phase 1 resolution — through the same getWhatsAppClient every send
 *  path uses, never a direct whatsapp_accounts query of its own. */
async function resolveAccount(
  db: SupabaseClient,
  lookup: { businessId: string } | { phoneNumberId: string },
  label: string,
): Promise<Resolved> {
  const { getWhatsAppClient } = await import('../src/lib/whatsapp/account-resolver');
  const verifyToken = await resolveVerifyToken(db);
  try {
    const client = await getWhatsAppClient(db, lookup);
    return {
      configSource: `whatsapp_accounts (${label})`,
      phoneNumberId: client.phoneNumberId,
      wabaId: client.wabaId ?? undefined,
      accessToken: client.token,
      verifyToken,
    };
  } catch (e) {
    console.warn(`⚠ Could not resolve WhatsApp account for ${label}: ${(e as Error).message}\n`);
    return { configSource: `whatsapp_accounts (${label}) — unresolved`, verifyToken };
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const db = supabaseUrl && serviceKey ? createClient(supabaseUrl, serviceKey) : null;

  const resolvedAccounts: Resolved[] = [];

  if (args.all) {
    if (!db) {
      console.error('✗ --all needs NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY set.');
      process.exitCode = 1;
      return;
    }
    const { data: accounts, error } = await db.from('whatsapp_accounts').select('business_id, phone_number_id');
    if (error || !accounts || accounts.length === 0) {
      console.error(`✗ No whatsapp_accounts rows found${error ? `: ${error.message}` : ''}.`);
      process.exitCode = 1;
      return;
    }
    for (const a of accounts) {
      resolvedAccounts.push(
        await resolveAccount(db, { phoneNumberId: a.phone_number_id as string }, `business=${a.business_id}`),
      );
    }
  } else if (args.business) {
    if (!db) {
      console.error('✗ --business needs NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY set.');
      process.exitCode = 1;
      return;
    }
    resolvedAccounts.push(await resolveAccount(db, { businessId: args.business }, `business=${args.business}`));
  } else {
    resolvedAccounts.push(await resolveLegacyConfig());
  }

  let anyFail = false;
  for (const resolved of resolvedAccounts) {
    const rows = await runChecksForAccount(
      resolved.configSource,
      resolved.phoneNumberId,
      resolved.wabaId,
      resolved.accessToken,
      resolved.verifyToken,
    );
    printTable(rows);
    const counts = { PASS: 0, FAIL: 0, WARN: 0, SKIP: 0 };
    for (const r of rows) counts[r.status]++;
    console.log(`\n${counts.PASS} passed · ${counts.WARN} warned · ${counts.FAIL} failed · ${counts.SKIP} skipped\n`);
    if (counts.FAIL > 0) anyFail = true;
  }

  process.exitCode = anyFail ? 1 : 0;
}

main().catch((e) => {
  console.error('Fatal error running whatsapp-check:', e);
  process.exitCode = 1;
});
