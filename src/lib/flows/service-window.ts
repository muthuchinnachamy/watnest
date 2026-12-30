/**
 * WhatsApp's 24-hour customer-service window — pure predicate plus a
 * thin DB lookup. Before this (INDUSTRY_FLOW_PACKS.md Part A finding
 * A3) nothing in the app tracked this proactively; every send just
 * hoped and let Meta's 131047 error surface after the fact.
 *
 * `conversations.last_customer_message_at` (migration 061) is kept
 * current by a DB trigger on `messages`, independent of which code
 * path inserted the row.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export const SERVICE_WINDOW_HOURS = 24;

export function isWithinServiceWindow(
  lastCustomerMessageAt: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!lastCustomerMessageAt) return false;
  const elapsedMs = now.getTime() - new Date(lastCustomerMessageAt).getTime();
  return elapsedMs < SERVICE_WINDOW_HOURS * 60 * 60 * 1000;
}

/**
 * Looks up `conversations.last_customer_message_at` and evaluates the
 * window against it. Returns `false` (outside the window — the safer
 * default for "can I send free text?") on any lookup error, so a
 * transient DB hiccup never causes an accidental free-form send
 * outside the real window.
 */
export async function isConversationWithinServiceWindow(
  db: SupabaseClient,
  conversationId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const { data, error } = await db
    .from("conversations")
    .select("last_customer_message_at")
    .eq("id", conversationId)
    .maybeSingle();
  if (error || !data) return false;
  return isWithinServiceWindow((data as { last_customer_message_at: string | null }).last_customer_message_at, now);
}
