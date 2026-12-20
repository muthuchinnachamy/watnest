/**
 * Validates every environment variable WACRM needs in production —
 * run before (or right after) a deploy to catch a missing or
 * malformed value before it becomes a runtime 500. Never prints an
 * actual value, only which variables are set and whether they look
 * well-formed — the rules themselves live in src/lib/deploy/check-env.ts
 * so they're unit-tested with Vitest, not just exercised by hand here.
 *
 *   npm run check:env                     # loads .env.local (or .env.production if NODE_ENV=production)
 *   npm run check:env -- --file <path>    # loads an explicit file instead
 */
import { loadEnvFile } from './lib/meta-client';
import { checkEnv } from '../src/lib/deploy/check-env';

const fileFlagIndex = process.argv.indexOf('--file');
const envFile =
  fileFlagIndex !== -1 ? process.argv[fileFlagIndex + 1] : process.env.NODE_ENV === 'production' ? '.env.production' : '.env.local';

if (fileFlagIndex !== -1 && !envFile) {
  console.error('✗ --file requires a path, e.g. --file .env.production');
  process.exit(1);
}

loadEnvFile(envFile);

const { ok, results } = checkEnv(process.env);

const nameWidth = Math.max(...results.map((r) => r.name.length), 'variable'.length);
const pad = (s: string, w: number) => s + ' '.repeat(Math.max(0, w - s.length));
const icon = { ok: '✓', missing: '✗', invalid: '✗' } as const;

console.log('\nEnvironment check');
console.log('='.repeat(70));
for (const r of results) {
  console.log(`${icon[r.status]} ${pad(r.name, nameWidth)}  ${r.message}`);
}
console.log('');
console.log(
  ok
    ? '✓ All required environment variables are present and well-formed.'
    : '✗ One or more environment variables need attention — see above.',
);

process.exitCode = ok ? 0 : 1;
