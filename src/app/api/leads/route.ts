import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/admin/admin-client";
import { requireAction } from "@/lib/business/access";

/**
 * GET /api/leads — Part D4's leads view for the pack packs that
 * write to `leads` (real_estate/restaurant_catering/
 * digital_marketing_agency — IndustryPackManifest.isLeadBusiness).
 * Scoped to pack leads only (`pack_key IS NOT NULL`) — this never
 * touches a row from Watnest's own sales pipeline (migration 031,
 * `source_tag`/`business_type`/the base `stage` enum), which has no
 * `pack_key` and belongs to the Demo business only.
 *
 * Resolves each lead's conversation via its own flow_run_id (not a
 * fresh contact+business lookup) — a lead always has exactly the one
 * flow run that created it, so this is both simpler and more precise
 * than picking "the latest conversation for this contact."
 */
export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const businessId = new URL(request.url).searchParams.get("businessId");
  const caller = await requireAction(supabase, user, "contacts.view", businessId);
  if (!caller) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const db = supabaseAdmin();
  const { data: leads, error } = await db
    .from("leads")
    .select("id, contact_id, name, phone, pack_key, pack_stage, lead_source, qualification, flow_run_id, created_at, updated_at")
    .eq("business_id", caller.businessId)
    .not("pack_key", "is", null)
    .order("created_at", { ascending: false });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const runIds = (leads ?? []).map((l) => l.flow_run_id).filter((id): id is string => Boolean(id));
  const { data: runs } = runIds.length
    ? await db.from("flow_runs").select("id, conversation_id").in("id", runIds)
    : { data: [] };
  const conversationByRun = new Map((runs ?? []).map((r) => [r.id as string, r.conversation_id as string | null]));

  const rows = (leads ?? []).map((l) => ({
    id: l.id,
    contactId: l.contact_id,
    name: l.name,
    phone: l.phone,
    packKey: l.pack_key,
    packStage: l.pack_stage,
    leadSource: l.lead_source,
    qualification: (l.qualification as Record<string, unknown>) ?? {},
    conversationId: l.flow_run_id ? (conversationByRun.get(l.flow_run_id) ?? null) : null,
    createdAt: l.created_at,
    updatedAt: l.updated_at,
  }));

  return NextResponse.json({ leads: rows });
}
