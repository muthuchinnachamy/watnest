import type { SupabaseClient } from "@supabase/supabase-js";

export interface SetupTimeResult {
  packAppliedAt: string | null;
  firstBroadcastAt: string | null;
  /** Hours between the two — null unless both timestamps exist and
   *  the broadcast is at or after the apply (a `sent` broadcast from
   *  before the pack was ever applied, e.g. one sent on the legacy
   *  single-account flow, doesn't count as "setup time"). */
  setupHours: number | null;
}

/**
 * Part D6's "setup time" metric — how long from a platform admin (or
 * owner) applying an industry pack to the business's first *sent*
 * broadcast. Read from two tables that already carry this, rather
 * than a new column to maintain:
 * - `audit_log`'s earliest `pack_applied` row for the business (the
 *   apply route already writes one — see packs/[key]/apply/route.ts)
 * - `broadcasts`' earliest `status = 'sent'` row for the business
 *   (a draft/scheduled-but-not-sent broadcast isn't "set up" yet)
 */
export async function computeSetupTime(db: SupabaseClient, businessId: string): Promise<SetupTimeResult> {
  const [{ data: applied }, { data: broadcast }] = await Promise.all([
    db
      .from("audit_log")
      .select("created_at")
      .eq("target_business_id", businessId)
      .eq("action", "pack_applied")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle(),
    db
      .from("broadcasts")
      .select("created_at")
      .eq("business_id", businessId)
      .eq("status", "sent")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle(),
  ]);

  const packAppliedAt = (applied as { created_at?: string } | null)?.created_at ?? null;
  const firstBroadcastAt = (broadcast as { created_at?: string } | null)?.created_at ?? null;

  let setupHours: number | null = null;
  if (packAppliedAt && firstBroadcastAt) {
    const diffMs = new Date(firstBroadcastAt).getTime() - new Date(packAppliedAt).getTime();
    if (diffMs >= 0) setupHours = diffMs / (60 * 60 * 1000);
  }

  return { packAppliedAt, firstBroadcastAt, setupHours };
}
