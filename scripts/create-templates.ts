/**
 * Creates WACRM's WhatsApp message templates via the Meta Graph API.
 *
 *   npx tsx scripts/create-templates.ts [--dry-run] [--only name,name] [--image path] [--business <id>]
 *
 * --dry-run   Build and print every payload; call nothing (no Meta
 *             requests at all, not even the existing-templates list).
 * --only      Comma-separated template names — only consider these.
 * --image     Header image to upload (default: scripts/assets/template-sample.jpg).
 * --business  Resolve waba_id/access token for this business via
 *             account-resolver (multi-business, M1-4) instead of the
 *             WHATSAPP_BUSINESS_ACCOUNT_ID/WHATSAPP_ACCESS_TOKEN env
 *             vars. META_APP_ID is still required from the
 *             environment either way — the resumable-upload endpoint
 *             needs an app id, not a business id.
 *
 * Idempotent: an existing (name, language) pair is skipped, never
 * recreated, so re-running after a partial failure is safe. Each
 * template is created independently — one failing doesn't stop the
 * rest. The template definitions, payload builder, and creation loop
 * live in src/lib/whatsapp/templates.ts, shared with the Settings →
 * Templates "Create standard templates" button.
 *
 * SECURITY: never prints the access token, app secret, or full
 * request headers — only masked previews (see scripts/lib/meta-client.ts).
 */

import { existsSync, statSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadEnvLocal, mask } from './lib/meta-client';
import {
  TEMPLATE_DEFS,
  RESULTS_SUMMARY_TEMPLATE,
  createStandardTemplates,
  createUtilityTemplate,
  type TemplateResultRow,
} from '../src/lib/whatsapp/templates';

loadEnvLocal();

const __dirname = dirname(fileURLToPath(import.meta.url));
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

interface Flags {
  dryRun: boolean;
  only: string[] | null;
  imagePath: string;
  businessId: string | null;
}

function parseFlags(argv: string[]): Flags {
  let dryRun = false;
  let only: string[] | null = null;
  let imagePath = resolve(__dirname, 'assets', 'template-sample.jpg');
  let businessId: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--only') {
      only = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    } else if (arg === '--image') {
      imagePath = resolve(process.cwd(), argv[++i] ?? imagePath);
    } else if (arg === '--business') {
      businessId = argv[++i] ?? null;
    }
  }
  return { dryRun, only, imagePath, businessId };
}

function printResults(results: TemplateResultRow[]): void {
  const nameWidth = Math.max(...results.map((r) => r.name.length), 'name'.length);
  const langWidth = Math.max(...results.map((r) => r.language.length), 'language'.length);
  const pad = (s: string, w: number) => s + ' '.repeat(Math.max(0, w - s.length));

  console.log('\nTemplate creation summary');
  console.log('='.repeat(40));
  console.log(`${pad('name', nameWidth)}  ${pad('language', langWidth)}  result`);
  console.log('-'.repeat(nameWidth + langWidth + 40));
  for (const r of results) {
    console.log(`${pad(r.name, nameWidth)}  ${pad(r.language, langWidth)}  ${r.result}`);
  }
}

export async function main(): Promise<void> {
  const flags = parseFlags(process.argv.slice(2));

  let accessToken: string | undefined;
  let wabaId: string | undefined;

  if (flags.businessId) {
    // Dynamic import, same reasoning as whatsapp-check.ts: these
    // modules read env vars (ENCRYPTION_KEY, WHATSAPP_SYSTEM_TOKEN) at
    // call time, which must happen AFTER loadEnvLocal() above — a
    // static top-level import would be hoisted before it.
    const { getWhatsAppClient } = await import('../src/lib/whatsapp/account-resolver');
    const { supabaseAdmin } = await import('../src/lib/admin/admin-client');
    try {
      const client = await getWhatsAppClient(supabaseAdmin(), { businessId: flags.businessId });
      accessToken = client.token;
      wabaId = client.wabaId ?? undefined;
    } catch (e) {
      console.error(`✗ Failed to resolve WhatsApp account for business ${flags.businessId}: ${(e as Error).message}`);
      process.exitCode = 1;
      return;
    }
  } else {
    accessToken = process.env.WHATSAPP_ACCESS_TOKEN || process.env.META_ACCESS_TOKEN;
    wabaId = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || process.env.META_WABA_ID;
  }
  const appId = process.env.META_APP_ID;

  if (!accessToken) {
    console.error('✗ No access token. Set WHATSAPP_ACCESS_TOKEN (or META_ACCESS_TOKEN) in .env.local, or pass --business.');
    process.exitCode = 1;
    return;
  }
  if (!wabaId) {
    console.error('✗ No WABA id. Set WHATSAPP_BUSINESS_ACCOUNT_ID (or META_WABA_ID) in .env.local, or pass --business.');
    process.exitCode = 1;
    return;
  }
  if (!appId) {
    console.error(
      '✗ META_APP_ID is not set.\n' +
        '  Find it at developers.facebook.com → My Apps → (your app) → App ID\n' +
        '  (shown at the top of the app dashboard, under the app name).\n' +
        '  Add it to .env.local as META_APP_ID=<your app id> and re-run.',
    );
    process.exitCode = 1;
    return;
  }

  console.log(`Access token: ${mask(accessToken)}`);
  console.log(`WABA id:      ${wabaId}`);
  console.log(`App id:       ${appId}`);
  console.log(`Business:     ${flags.businessId ?? '(env vars)'}`);
  console.log(`Dry run:      ${flags.dryRun}`);
  console.log(`Image path:   ${flags.imagePath}`);
  console.log('');

  if (!existsSync(flags.imagePath)) {
    console.error(
      `✗ Image file not found: ${flags.imagePath}\n` + `  Put a JPG (under 5 MB) there, or pass --image <path>.`,
    );
    process.exitCode = 1;
    return;
  }
  const imageSize = statSync(flags.imagePath).size;
  if (imageSize > MAX_IMAGE_BYTES) {
    console.error(
      `✗ Image file is ${(imageSize / 1024 / 1024).toFixed(2)} MB — must be under 5 MB: ${flags.imagePath}`,
    );
    process.exitCode = 1;
    return;
  }

  if (flags.only) {
    const unknown = flags.only.filter((n) => !TEMPLATE_DEFS.some((d) => d.name === n));
    if (unknown.length > 0) {
      console.warn(`⚠ --only names not recognized (ignored): ${unknown.join(', ')}`);
    }
  }

  // results_summary_v1 (T9) has no image header, so it's created via
  // a separate no-upload call rather than createStandardTemplates'
  // shared-header-image loop — considered whenever --only is omitted
  // or explicitly names it.
  const wantsResultsSummary = !flags.only || flags.only.includes(RESULTS_SUMMARY_TEMPLATE.name);

  if (flags.dryRun) {
    const defs = flags.only ? TEMPLATE_DEFS.filter((d) => flags.only!.includes(d.name)) : TEMPLATE_DEFS;
    for (const def of defs) {
      console.log(`--- ${def.name} [${def.language}] (dry run — not sent) ---`);
      console.log(JSON.stringify({ name: def.name, language: def.language, bodyExamples: def.bodyExamples }, null, 2));
      console.log('');
    }
    const dryResults = defs.map((d) => ({ name: d.name, language: d.language, result: 'dry-run (not created)' }));
    if (wantsResultsSummary) {
      console.log(`--- ${RESULTS_SUMMARY_TEMPLATE.name} [${RESULTS_SUMMARY_TEMPLATE.language}] (dry run — not sent) ---`);
      console.log(JSON.stringify(RESULTS_SUMMARY_TEMPLATE, null, 2));
      console.log('');
      dryResults.push({ name: RESULTS_SUMMARY_TEMPLATE.name, language: RESULTS_SUMMARY_TEMPLATE.language, result: 'dry-run (not created)' });
    }
    printResults(dryResults);
    return;
  }

  const results = await createStandardTemplates({
    wabaId,
    accessToken,
    appId,
    imageBuffer: readFileSync(flags.imagePath),
    only: flags.only ?? undefined,
  });

  if (wantsResultsSummary) {
    results.push(await createUtilityTemplate({ wabaId, accessToken, def: RESULTS_SUMMARY_TEMPLATE }));
  }

  printResults(results);
  process.exitCode = results.some((r) => r.result.startsWith('failed')) ? 1 : 0;
}

// Only run when this file is the actual entry point — importing it
// from a test must never trigger a live run.
const isMainModule = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1] as string).href;
if (isMainModule) {
  main().catch((e) => {
    console.error('Fatal error running create-templates:', e);
    process.exitCode = 1;
  });
}
