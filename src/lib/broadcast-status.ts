/**
 * Shared status badge config for broadcasts + recipients.
 *
 * Previously `statusConfig` was defined inline in both
 * /broadcasts/page.tsx and /broadcasts/[id]/page.tsx with slight
 * drift risk. One source of truth now.
 *
 * Dark-theme only — bg-*-500/10 + text-*-400 + border-*-500/20.
 */

import type { BroadcastStatus, RecipientStatus } from "@/types";
import { getErrorHint } from "@/lib/whatsapp/meta-error-hints";

export interface StatusDisplay {
  label: string;
  classes: string;
  /**
   * Set true for statuses that should pulse in the UI to convey
   * "live / in-flight" — currently only `sending`.
   */
  pulse?: boolean;
}

export const broadcastStatusConfig: Record<BroadcastStatus, StatusDisplay> = {
  draft: {
    label: "Draft",
    classes: "bg-slate-500/10 text-slate-400 border-slate-500/20",
  },
  scheduled: {
    label: "Scheduled",
    classes: "bg-blue-500/10 text-blue-400 border-blue-500/20",
  },
  queued: {
    label: "Queued",
    classes: "bg-slate-500/10 text-slate-300 border-slate-500/20",
    pulse: true,
  },
  sending: {
    label: "Sending",
    classes: "bg-yellow-500/10 text-yellow-400 border-yellow-500/20",
    pulse: true,
  },
  paused: {
    label: "Paused",
    classes: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  },
  cancelled: {
    label: "Cancelled",
    classes: "bg-slate-500/10 text-slate-400 border-slate-500/20",
  },
  sent: {
    label: "Sent",
    classes: "bg-primary/10 text-primary border-primary/20",
  },
  failed: {
    label: "Failed",
    classes: "bg-red-500/10 text-red-400 border-red-500/20",
  },
};

export const recipientStatusConfig: Record<RecipientStatus, StatusDisplay> = {
  pending: {
    label: "Pending",
    classes: "bg-slate-500/10 text-slate-400 border-slate-500/20",
  },
  queued: {
    label: "Queued",
    classes: "bg-slate-500/10 text-slate-300 border-slate-500/20",
  },
  sending: {
    label: "Sending",
    classes: "bg-yellow-500/10 text-yellow-400 border-yellow-500/20",
    pulse: true,
  },
  cancelled: {
    label: "Cancelled",
    classes: "bg-slate-500/10 text-slate-400 border-slate-500/20",
  },
  sent: {
    label: "Sent",
    classes: "bg-blue-500/10 text-blue-400 border-blue-500/20",
  },
  delivered: {
    label: "Delivered",
    classes: "bg-primary/10 text-primary border-primary/20",
  },
  read: {
    label: "Read",
    classes: "bg-primary/10 text-primary border-primary/20",
  },
  replied: {
    label: "Replied",
    classes: "bg-purple-500/10 text-purple-400 border-purple-500/20",
  },
  failed: {
    label: "Failed",
    classes: "bg-red-500/10 text-red-400 border-red-500/20",
  },
  skipped_no_consent: {
    label: "Skipped (no consent)",
    classes: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  },
};

/**
 * Tolerant lookup — callers often have a generic string status
 * coming from Supabase. Falls back to the "draft" / "pending"
 * entry so the UI never crashes on an unknown value.
 */
export function getBroadcastStatus(status: string): StatusDisplay {
  return (
    broadcastStatusConfig[status as BroadcastStatus] ??
    broadcastStatusConfig.draft
  );
}

export function getRecipientStatus(status: string): StatusDisplay {
  return (
    recipientStatusConfig[status as RecipientStatus] ??
    recipientStatusConfig.pending
  );
}

/**
 * Human-readable failure reason for a recipient/message row, combining
 * both failure sources: the worker's synchronous send-time rejection
 * (`error_message`, set by broadcasts/worker.ts) and the webhook's
 * async 'failed' status callback (`error_title`/`error_detail`, set by
 * the webhook's handleStatusUpdate — migration 025). `error_title`
 * wins when both are present since it's Meta's own short label.
 */
export function getRecipientFailureReason(row: {
  error_code?: string | null;
  error_title?: string | null;
  error_detail?: string | null;
  error_message?: string | null;
}): { reason: string; hint?: string } | null {
  const reason = row.error_title || row.error_message || row.error_detail;
  if (!reason) return null;
  return { reason, hint: getErrorHint(row.error_code) };
}
