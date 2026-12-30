/**
 * Shared ownership lookup for the D2 business-flows API routes — a
 * business_flows row ownership check scoped to the caller's
 * business_id (RLS already enforces this for a real session; this is
 * the explicit check the service-role admin client needs, same
 * posture CLAUDE.md requires for every service-role write).
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export interface BusinessFlowRow {
  id: string;
  business_id: string;
  pack_key: string;
  flow_key: string;
  flow_id: string | null;
  edited_texts: Record<string, string>;
  active: boolean;
}

export async function loadOwnedBusinessFlow(
  db: SupabaseClient,
  id: string,
  businessId: string,
): Promise<BusinessFlowRow | null> {
  const { data } = await db
    .from("business_flows")
    .select("id, business_id, pack_key, flow_key, flow_id, edited_texts, active")
    .eq("id", id)
    .maybeSingle();
  const row = data as BusinessFlowRow | null;
  if (!row || row.business_id !== businessId) return null;
  return row;
}
