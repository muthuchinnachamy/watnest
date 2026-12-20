/**
 * Shared Meta Graph API helpers for scripts/ — these run standalone
 * via `npx tsx scripts/<name>.ts`, outside Next.js (which would
 * otherwise load .env.local for us). Used by whatsapp-check.ts and
 * create-templates.ts; keep anything both need here instead of
 * duplicating it.
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// This file lives at scripts/lib/meta-client.ts — repo root is two
// directories up, regardless of which script imports it.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const META_API_VERSION = 'v21.0';
export const META_BASE = `https://graph.facebook.com/${META_API_VERSION}`;

/**
 * .env file loader — this repo has no `dotenv` dependency. Call this
 * BEFORE reading any process.env value, and before any STATIC
 * top-level `import` of a module that reads process.env at load time
 * (static imports are hoisted above a call to this one) — use a
 * dynamic `import()` after calling this instead, same as
 * whatsapp-check.ts does for src/lib/whatsapp/encryption.ts.
 *
 * `file` may be absolute, or relative to the repo root.
 */
export function loadEnvFile(file: string): void {
  const path = resolve(REPO_ROOT, file);
  if (!existsSync(path)) {
    console.warn(`⚠ ${path} not found — relying on whatever is already in the environment.\n`);
    return;
  }
  for (const rawLine of readFileSync(path, 'utf8').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

/** Convenience wrapper most scripts use unchanged — always `.env.local`. */
export function loadEnvLocal(): void {
  loadEnvFile('.env.local');
}

/** Never log a secret in full — first/last 4 chars + length is enough
 *  to confirm "yes, something is configured" without exposing it. */
export function mask(secret: string | undefined | null): string {
  if (!secret) return '(none)';
  if (secret.length <= 8) return '*'.repeat(secret.length);
  return `${secret.slice(0, 4)}…${secret.slice(-4)} (${secret.length} chars)`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface MetaResponse<T = any> {
  ok: boolean;
  status: number;
  json: T;
}

/** Bearer-authenticated request against the Graph API. `path` is
 *  appended to META_BASE unless it's already a full URL. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function metaFetch<T = any>(
  path: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<MetaResponse<T>> {
  const url = path.startsWith('http') ? path : `${META_BASE}${path}`;
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${accessToken}`, ...(init.headers ?? {}) },
  });
  let json: T | null = null;
  try {
    json = await res.json();
  } catch {
    // non-JSON body — leave json null, caller handles res.ok itself
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { ok: res.ok, status: res.status, json: json as any };
}

/** Bearer-authenticated GET — the common case, kept as its own name
 *  since every read-only check uses it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function metaGet<T = any>(path: string, accessToken: string): Promise<MetaResponse<T>> {
  return metaFetch<T>(path, accessToken, { method: 'GET' });
}

export function metaErrorMessage(json: unknown): string {
  const err = (json as { error?: { message?: string; code?: number; error_subcode?: number } } | null)?.error;
  if (!err) return '(no error detail)';
  return `${err.message ?? 'unknown'} (code ${err.code ?? '?'}${err.error_subcode ? `/${err.error_subcode}` : ''})`;
}

export function metaErrorSubcode(json: unknown): number | undefined {
  return (json as { error?: { error_subcode?: number } } | null)?.error?.error_subcode;
}
