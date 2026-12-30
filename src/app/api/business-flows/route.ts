import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/admin/admin-client";
import { requireBusinessRoleAccess } from "@/lib/business/access";

/**
 * GET /api/business-flows — Part D2's "Automation → Flows" list: the
 * business's pack-sourced flows (business_flows, one row per applied
 * pack flow) joined with their `flows` row for the live on/off state
 * and name. Distinct from GET /api/flows, which lists hand-built
 * Flows-BETA flows — a business_flows row always has a backing
 * `flows` row (apply-pack.ts creates it), but not every `flows` row
 * has a business_flows row (hand-built ones don't).
 */
export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const businessId = new URL(request.url).searchParams.get("businessId");
  const caller = await requireBusinessRoleAccess(supabase, user, businessId);
  if (!caller) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const admin = supabaseAdmin();
  const { data: businessFlows, error } = await admin
    .from("business_flows")
    .select("id, pack_key, flow_key, flow_id, active, edited_texts, updated_at")
    .eq("business_id", caller.businessId)
    .order("created_at", { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const flowIds = (businessFlows ?? []).map((r) => r.flow_id).filter((id): id is string => Boolean(id));
  const { data: flows } = flowIds.length
    ? await admin.from("flows").select("id, name, status, execution_count").in("id", flowIds)
    : { data: [] };
  const flowById = new Map((flows ?? []).map((f) => [f.id as string, f]));

  const rows = (businessFlows ?? []).map((bf) => ({
    id: bf.id,
    packKey: bf.pack_key,
    flowKey: bf.flow_key,
    flowId: bf.flow_id,
    active: bf.active,
    editedTexts: (bf.edited_texts as Record<string, string>) ?? {},
    editedTextCount: Object.keys((bf.edited_texts as Record<string, string>) ?? {}).length,
    name: bf.flow_id ? (flowById.get(bf.flow_id)?.name ?? bf.flow_key) : bf.flow_key,
    status: bf.flow_id ? flowById.get(bf.flow_id)?.status : null,
    executionCount: bf.flow_id ? (flowById.get(bf.flow_id)?.execution_count ?? 0) : 0,
  }));

  return NextResponse.json({ flows: rows });
}
