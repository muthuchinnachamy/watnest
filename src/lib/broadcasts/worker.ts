import type { SupabaseClient } from '@supabase/supabase-js';
import type { Broadcast, BroadcastRecipient, Contact } from '@/types';
import { claimBatch, reapStaleSends } from './claim';
import { classifyMetaError, shouldRetry, nextRunAt } from './retry';
import { resolveVariables, fetchCustomValueIndex, type CustomValueIndex } from './variables';
import {
  sendTemplateMessage,
  uploadMedia,
  MetaApiError,
  type MetaSendResult,
  type TemplateHeaderImage,
  type TemplateButtonParam,
} from '@/lib/whatsapp/meta-api';
import { sendTemplateWithFallbacks } from './template-send';
import { buildButtonPayload } from './button-actions';
import { decrypt } from '@/lib/whatsapp/encryption';
import {
  sanitizePhoneForMeta,
  isValidE164,
  phoneVariants,
  isRecipientNotAllowedError,
} from '@/lib/whatsapp/phone-utils';

/**
 * The queued, throttled worker that replaced the synchronous
 * per-request send loop (T6). One POST /api/whatsapp/broadcast/worker
 * call = one "cycle": reap crashed claims, then repeatedly claim a
 * batch and drain it (respecting each broadcast's own rate_per_second)
 * until either nothing is left to claim or the time budget runs out.
 * Meant to be hit by an external cron roughly once a minute — see
 * README's "Background jobs" section.
 *
 * Every dependency the loop needs (clock, sleep, the Meta call
 * itself, decrypt) is injectable so tests can run an entire
 * multi-thousand-row cycle under fake timers with a mocked Meta call,
 * without any real network I/O or wall-clock delay.
 */

type SendFn = (args: {
  phoneNumberId: string;
  accessToken: string;
  to: string;
  templateName: string;
  language?: string;
  params?: string[];
  /** Set when the broadcast has a header_media_id (T7). */
  headerImage?: TemplateHeaderImage;
  /** Set when the broadcast has a button_action (T8). */
  buttons?: TemplateButtonParam[];
}) => Promise<MetaSendResult>;

/** Re-uploads a broadcast's header image (from its stored public
 *  header_image_url) and returns the new Meta media id — used to
 *  recover from a cached header_media_id that Meta rejects at send
 *  time (T7 follow-up: media re-upload on expiry/rejection). */
type ReuploadHeaderImageFn = (
  db: SupabaseClient,
  broadcast: Broadcast,
  phoneNumberId: string,
  accessToken: string,
) => Promise<string>;

async function defaultReuploadHeaderImage(
  db: SupabaseClient,
  broadcast: Broadcast,
  phoneNumberId: string,
  accessToken: string,
): Promise<string> {
  if (!broadcast.header_image_url) {
    throw new Error('no header_image_url stored to re-upload from');
  }
  const res = await fetch(broadcast.header_image_url);
  if (!res.ok) throw new Error(`failed to fetch header image for re-upload: ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  const mimeType = res.headers.get('content-type') || 'image/jpeg';
  const { mediaId } = await uploadMedia({ phoneNumberId, accessToken, buffer, mimeType, filename: 'header-image' });
  await db.from('broadcasts').update({ header_media_id: mediaId }).eq('id', broadcast.id);
  return mediaId;
}

export interface WorkerDeps {
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  send?: SendFn;
  decrypt?: (ciphertext: string) => string;
  reuploadHeaderImage?: ReuploadHeaderImageFn;
  /** Rows claimed per `claim_broadcast_recipients` call. */
  batchSize?: number;
  /** Stop claiming new batches once this much wall-clock time has
   *  elapsed in the cycle — keeps one worker invocation inside a
   *  serverless/cron function's own timeout. */
  timeBudgetMs?: number;
  /** Passed through to reap_stale_broadcast_sends. */
  staleMinutes?: number;
}

export interface WorkerCycleSummary {
  claimedTotal: number;
  sent: number;
  retried: number;
  failed: number;
  skippedNoConsent: number;
  reaped: number;
}

interface WhatsappConfigRow {
  user_id: string;
  phone_number_id: string;
  access_token: string;
}

function emptySummary(): WorkerCycleSummary {
  return { claimedTotal: 0, sent: 0, retried: 0, failed: 0, skippedNoConsent: 0, reaped: 0 };
}

/**
 * Re-checks consent, ownership, and phone validity fresh — right
 * before the Meta call — exactly like the old synchronous route did
 * (T5's "assertion right before each send"), just relocated here now
 * that the worker is what actually sends. A row can sit queued for
 * minutes (rate limiting) or days (scheduled_at), so a lot can change
 * between "this contact was eligible when the broadcast was created"
 * and "we're about to message them" — a mid-flight STOP being the
 * main one.
 *
 * `contact.user_id !== broadcast.user_id` is the cross-tenant guard:
 * broadcast_recipients.contact_id has no user_id of its own, so
 * without this check a crafted contact_id belonging to a different
 * account would otherwise resolve to a real, opted-in contact — just
 * the wrong one.
 */
async function processClaimedRow(
  db: SupabaseClient,
  row: BroadcastRecipient,
  broadcast: Broadcast,
  contact: Contact | undefined,
  config: WhatsappConfigRow | undefined,
  customValues: CustomValueIndex,
  deps: Required<Pick<WorkerDeps, 'now' | 'send' | 'decrypt' | 'reuploadHeaderImage'>>,
): Promise<keyof Omit<WorkerCycleSummary, 'claimedTotal' | 'reaped'>> {
  if (!contact || contact.user_id !== broadcast.user_id || contact.opt_in_status !== 'yes') {
    await db
      .from('broadcast_recipients')
      .update({ status: 'skipped_no_consent', error_message: 'Contact is no longer opted in' })
      .eq('id', row.id);
    return 'skippedNoConsent';
  }

  const sanitized = sanitizePhoneForMeta(contact.phone);
  if (!isValidE164(sanitized)) {
    await db
      .from('broadcast_recipients')
      .update({ status: 'failed', error_message: 'Invalid phone number format' })
      .eq('id', row.id);
    return 'failed';
  }

  if (!config) {
    await db
      .from('broadcast_recipients')
      .update({ status: 'failed', error_message: 'WhatsApp not configured for this account' })
      .eq('id', row.id);
    return 'failed';
  }

  const params = resolveVariables(
    (broadcast.template_variables as Record<string, Parameters<typeof resolveVariables>[0][string]>) ?? {},
    contact,
    customValues.get(contact.id),
  );

  const variants = phoneVariants(sanitized);
  let sentMessageId: string | null = null;
  let lastError: unknown = null;

  for (const variant of variants) {
    try {
      const accessToken = deps.decrypt(config.access_token);
      const result = await sendTemplateWithFallbacks(
        {
          phoneNumberId: config.phone_number_id,
          accessToken,
          to: variant,
          templateName: broadcast.template_name,
          language: broadcast.template_language,
          params,
          headerImage: broadcast.header_media_id ? { id: broadcast.header_media_id } : undefined,
          buttons: broadcast.button_action
            ? [{ type: 'quick_reply', index: 0, payload: buildButtonPayload(broadcast.button_action, broadcast.id) }]
            : undefined,
        },
        {
          send: deps.send,
          reuploadHeaderImage: broadcast.header_media_id
            ? () => deps.reuploadHeaderImage(db, broadcast, config.phone_number_id, accessToken)
            : undefined,
        },
      );
      sentMessageId = result.messageId;
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      if (!isRecipientNotAllowedError(message)) break;
      // else retry with next phone variant
    }
  }

  if (sentMessageId) {
    await db
      .from('broadcast_recipients')
      .update({
        status: 'sent',
        sent_at: deps.now().toISOString(),
        whatsapp_message_id: sentMessageId,
        error_message: null,
        error_code: null,
      })
      .eq('id', row.id);
    return 'sent';
  }

  const message = lastError instanceof Error ? lastError.message : 'Unknown error';
  const errorCode =
    lastError instanceof MetaApiError
      ? String(lastError.errorSubcode ?? lastError.code ?? '')
      : undefined;

  if (classifyMetaError(lastError) === 'retryable' && shouldRetry(row.attempt_count)) {
    await db
      .from('broadcast_recipients')
      .update({
        status: 'queued',
        run_at: nextRunAt(row.attempt_count, deps.now()).toISOString(),
        error_message: message,
        error_code: errorCode ?? null,
      })
      .eq('id', row.id);
    return 'retried';
  }

  await db
    .from('broadcast_recipients')
    .update({ status: 'failed', error_message: message, error_code: errorCode ?? null })
    .eq('id', row.id);
  return 'failed';
}

/** If a broadcast has nothing left queued/sending, flip it to its
 *  terminal status. No-ops for a broadcast already paused/cancelled/
 *  terminal — pause/cancel own that transition, not this. */
async function finalizeIfDone(db: SupabaseClient, broadcastId: string): Promise<void> {
  const { count } = await db
    .from('broadcast_recipients')
    .select('id', { count: 'exact', head: true })
    .eq('broadcast_id', broadcastId)
    .in('status', ['queued', 'sending']);
  if ((count ?? 0) > 0) return;

  const { data: bc } = await db
    .from('broadcasts')
    .select('sent_count, status')
    .eq('id', broadcastId)
    .maybeSingle();
  if (!bc || !['queued', 'sending', 'scheduled'].includes(bc.status as string)) return;

  const finalStatus = (bc.sent_count as number) > 0 ? 'sent' : 'failed';
  await db
    .from('broadcasts')
    .update({ status: finalStatus })
    .eq('id', broadcastId)
    .in('status', ['queued', 'sending', 'scheduled']);
}

export async function runWorkerCycle(
  db: SupabaseClient,
  deps: WorkerDeps = {},
): Promise<WorkerCycleSummary> {
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const send: SendFn = deps.send ?? sendTemplateMessage;
  const reuploadHeaderImage: ReuploadHeaderImageFn = deps.reuploadHeaderImage ?? defaultReuploadHeaderImage;
  const decryptFn = deps.decrypt ?? decrypt;
  const batchSize = deps.batchSize ?? 50;
  const timeBudgetMs = deps.timeBudgetMs ?? 50_000;
  const staleMinutes = deps.staleMinutes ?? 5;

  const summary = emptySummary();
  const startedAt = now().getTime();
  // Per-broadcast throttle state — persists across claim iterations
  // within this cycle so a broadcast whose rows span multiple claimed
  // batches still gets one continuous rate, not a reset-per-batch one.
  const nextAllowedAt = new Map<string, number>();
  const touchedBroadcastIds = new Set<string>();

  summary.reaped = await reapStaleSends(db, staleMinutes);

  cycle: while (now().getTime() - startedAt < timeBudgetMs) {
    const claimed = await claimBatch(db, batchSize);
    if (claimed.length === 0) break;
    summary.claimedTotal += claimed.length;

    const broadcastIds = [...new Set(claimed.map((r) => r.broadcast_id))];
    const { data: broadcastRows } = await db
      .from('broadcasts')
      .select('*')
      .in('id', broadcastIds);
    const broadcasts = new Map<string, Broadcast>(
      (broadcastRows ?? []).map((b) => [b.id as string, b as Broadcast]),
    );

    const toActivate = broadcastIds.filter((id) =>
      ['queued', 'scheduled'].includes(broadcasts.get(id)?.status ?? ''),
    );
    if (toActivate.length > 0) {
      await db
        .from('broadcasts')
        .update({ status: 'sending' })
        .in('id', toActivate)
        .in('status', ['queued', 'scheduled']);
      for (const id of toActivate) {
        const b = broadcasts.get(id);
        if (b) b.status = 'sending';
      }
    }

    const contactIds = [
      ...new Set(claimed.map((r) => r.contact_id).filter((id): id is string => Boolean(id))),
    ];
    const { data: contactRows } =
      contactIds.length > 0
        ? await db.from('contacts').select('*').in('id', contactIds)
        : { data: [] };
    const contacts = new Map<string, Contact>(
      (contactRows ?? []).map((c) => [c.id as string, c as Contact]),
    );

    const userIds = [...new Set([...broadcasts.values()].map((b) => b.user_id))];
    const { data: configRows } =
      userIds.length > 0
        ? await db.from('whatsapp_config').select('user_id, phone_number_id, access_token').in('user_id', userIds)
        : { data: [] };
    const configs = new Map<string, WhatsappConfigRow>(
      (configRows ?? []).map((c) => [c.user_id as string, c as WhatsappConfigRow]),
    );

    const customValues = await fetchCustomValueIndex(db, contactIds);

    const byBroadcast = new Map<string, BroadcastRecipient[]>();
    for (const row of claimed) {
      const list = byBroadcast.get(row.broadcast_id) ?? [];
      list.push(row);
      byBroadcast.set(row.broadcast_id, list);
    }

    for (const [broadcastId, rows] of byBroadcast) {
      touchedBroadcastIds.add(broadcastId);
      const broadcast = broadcasts.get(broadcastId);
      if (!broadcast) continue; // FK guarantees this shouldn't happen

      const rate = Math.min(20, Math.max(1, broadcast.rate_per_second || 10));
      const minIntervalMs = 1000 / rate;
      const config = configs.get(broadcast.user_id);

      for (const row of rows) {
        // Checked per-row, not just between claim batches — a single
        // claimed batch (up to `batchSize` rows) can take far longer
        // than the remaining budget to drain at a low rate, and a
        // stuck worker invocation should still exit on schedule so
        // the next cron tick (and other broadcasts) aren't starved.
        if (now().getTime() - startedAt >= timeBudgetMs) break cycle;

        const current = now().getTime();
        const target = nextAllowedAt.get(broadcastId) ?? 0;
        const waitMs = Math.max(0, target - current);
        if (waitMs > 0) await sleep(waitMs);

        const sendTime = Math.max(now().getTime(), target);
        nextAllowedAt.set(broadcastId, sendTime + minIntervalMs);

        const contact = row.contact_id ? contacts.get(row.contact_id) : undefined;
        const outcome = await processClaimedRow(db, row, broadcast, contact, config, customValues, {
          now,
          send,
          decrypt: decryptFn,
          reuploadHeaderImage,
        });
        summary[outcome] += 1;
      }
    }
  }

  for (const broadcastId of touchedBroadcastIds) {
    await finalizeIfDone(db, broadcastId);
  }

  return summary;
}
