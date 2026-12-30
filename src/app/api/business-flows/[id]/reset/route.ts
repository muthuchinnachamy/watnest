import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/admin/admin-client";
import { requireAction } from "@/lib/business/access";
import { loadOwnedBusinessFlow } from "@/lib/packs/business-flow-access";
import { getPack } from "@/lib/packs";
import { applyPackFlow } from "@/lib/flows/apply-pack";

const DEFINITION_VERSION = 1;

/**
 * POST /api/business-flows/[id]/reset — D2's "Reset to pack default".
 * Clears the given override keys (or every override when `keys` is
 * omitted) and re-compiles via the same applyPackFlow apply-pack.ts
 * already uses, which writes the pack's own stock text back onto
 * flow_nodes for any field with no remaining override — reusing the
 * tested apply pipeline instead of recomputing text restoration here.
 * The flow's current on/off state is preserved, same as a normal
 * re-apply.
 */

const bodySchema = z.object({ businessId: z.string().uuid().optional(), keys: z.array(z.string()).optional() });

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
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

  const pack = getPack(row.pack_key);
  const flow = pack?.definition.flows.find((f) => f.key === row.flow_key);
  if (!pack || !flow) {
    return NextResponse.json({ error: "This flow's pack definition is no longer available." }, { status: 409 });
  }

  const nextEditedTexts = { ...row.edited_texts };
  if (body.data.keys) {
    for (const key of body.data.keys) delete nextEditedTexts[key];
  } else {
    for (const key of Object.keys(nextEditedTexts)) delete nextEditedTexts[key];
  }
  const { error: bfErr } = await admin.from("business_flows").update({ edited_texts: nextEditedTexts }).eq("id", id);
  if (bfErr) return NextResponse.json({ error: bfErr.message }, { status: 500 });

  const result = await applyPackFlow({
    db: admin,
    userId: caller.userId,
    businessId: caller.businessId,
    packKey: pack.key,
    flow,
    active: row.active,
    definitionVersion: DEFINITION_VERSION,
  });
  if (!result.ok) return NextResponse.json({ ok: false, issues: result.issues }, { status: 422 });

  return NextResponse.json({ ok: true });
}
