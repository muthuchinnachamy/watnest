/**
 * Dev/admin-only escape hatch: sets a user's password directly via
 * the service-role Admin API (bypasses the whole invite/reset email
 * link flow entirely) and confirms their email, for unblocking a test
 * user whose invite/reset link never worked.
 *
 * Reads email and password from interactive prompts (never argv/env —
 * a password passed as a CLI arg lands in shell history and `ps`
 * output). The password is masked while typing and never logged,
 * including on error.
 *
 *   npx tsx scripts/set-user-password.ts
 */
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { loadEnvLocal } from './lib/meta-client';

loadEnvLocal();

function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

// Control byte codes, written as numeric constants (not literal bytes
// in the source) so they can't get mangled by editing/copying: CR/LF/
// EOT (Ctrl-D) end input like Enter, ETX (Ctrl-C) aborts, DEL/BS erase
// one character.
const CTRL_CR = 0x0d;
const CTRL_LF = 0x0a;
const CTRL_ETX = 0x03;
const CTRL_EOT = 0x04;
const CTRL_DEL = 0x7f;
const CTRL_BS = 0x08;

/**
 * Masks input as it's typed — readline has no built-in password mode.
 *
 * Deliberately does NOT call stdin.setEncoding('utf8'): with an
 * encoding set, Node delivers 'data' events as decoded strings, not
 * Buffers, so comparing chunk[0] against a numeric control code (CR,
 * LF, ...) silently never matches — Enter would just get appended to
 * the password like any other character and the prompt would never
 * resolve. Working in raw bytes avoids that mismatch entirely, and is
 * also what makes checking one byte at a time correct regardless of
 * whether the terminal delivers Enter as a single '\r' or a combined
 * '\r\n' in one chunk.
 */
function askMasked(question: string): Promise<string> {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    process.stdout.write(question);

    const bytes: number[] = [];
    const onData = (chunk: Buffer) => {
      for (let i = 0; i < chunk.length; i++) {
        const byte = chunk[i];

        if (byte === CTRL_CR || byte === CTRL_LF || byte === CTRL_EOT) {
          stdin.removeListener('data', onData);
          stdin.setRawMode?.(false);
          stdin.pause();
          process.stdout.write('\n');
          resolve(Buffer.from(bytes).toString('utf8'));
          return;
        }
        if (byte === CTRL_ETX) {
          process.stdout.write('\n');
          process.exit(1);
        }
        if (byte === CTRL_DEL || byte === CTRL_BS) {
          if (bytes.length > 0) {
            bytes.pop();
            process.stdout.write('\b \b');
          }
          continue;
        }

        bytes.push(byte);
        process.stdout.write('*');
      }
    };

    stdin.setRawMode?.(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

async function main(): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    console.error('✗ NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (.env.local).');
    process.exitCode = 1;
    return;
  }
  const admin = createClient(url, serviceKey);

  const email = (await ask('Email: ')).toLowerCase();
  if (!email) {
    console.error('✗ Email is required.');
    process.exitCode = 1;
    return;
  }

  const { data: list, error: listError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (listError) {
    console.error(`✗ Failed to look up users: ${listError.message}`);
    process.exitCode = 1;
    return;
  }
  const user = list.users.find((u) => u.email?.toLowerCase() === email);
  if (!user) {
    console.error(`✗ No user found with email ${email}`);
    process.exitCode = 1;
    return;
  }

  const password = await askMasked('New password (min 6 chars): ');
  if (password.length < 6) {
    console.error('✗ Password must be at least 6 characters.');
    process.exitCode = 1;
    return;
  }
  const confirm = await askMasked('Confirm password: ');
  if (password !== confirm) {
    console.error('✗ Passwords do not match.');
    process.exitCode = 1;
    return;
  }

  const { error: updateError } = await admin.auth.admin.updateUserById(user.id, {
    password,
    email_confirm: true,
  });
  if (updateError) {
    console.error(`✗ Failed to update user: ${updateError.message}`);
    process.exitCode = 1;
    return;
  }

  console.log(`✓ Password set and email confirmed for ${email}.`);
}

const isMainModule = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1] as string).href;
if (isMainModule) {
  main().catch((e) => {
    console.error('Fatal error running set-user-password:', e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });
}
