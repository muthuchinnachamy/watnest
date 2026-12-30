import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/admin/admin-client";
import { requireAction } from "@/lib/business/access";
import { loadOwnedBusinessFlow } from "@/lib/packs/business-flow-access";

/**
 * PATCH /api/business-flows/[id] — D2's on/off toggle. Flips both
 * business_flows.active (apply-pack.ts's re-apply reads this back so
 * a later re-apply doesn't silently re-enable a flow the owner
 * turned off) and the live flows.status the engine's trigger
 * matching actually checks (`active`/`draft`) — toggling only one of
 * the two would either not take effect or not survive a re-apply.
 */

const bodySchema = z.object({ businessId: z.string().uuid().optional(), active: z.boolean() });

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = bodySchema.safeParse(await request.json().catch(() => ({})));
  if (!body.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const caller = await requireAction(supabase, user, "automations.manage", body.data.businessId ?? null);
  if (!caller) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const admin = supabaseAdmin();
  const row = await loadOwnedBusinessFlow(admin, id, caller.businessId);
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const { error: bfErr } = await admin.from("business_flows").update({ active: body.data.active }).eq("id", id);
  if (bfErr) return NextResponse.json({ error: bfErr.message }, { status: 500 });

  if (row.flow_id) {
    const { error: flowErr } = await admin
      .from("flows")
      .update({ status: body.data.active ? "active" : "draft" })
      .eq("id", row.flow_id);
    if (flowErr) return NextResponse.json({ error: flowErr.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, active: body.data.active });
}
