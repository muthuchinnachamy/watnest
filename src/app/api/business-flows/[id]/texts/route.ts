import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/admin/admin-client";
import { requireAction } from "@/lib/business/access";
import { loadOwnedBusinessFlow } from "@/lib/packs/business-flow-access";

/**
 * PATCH /api/business-flows/[id]/texts — D2's "edit texts per
 * language (not the structure)". Writes through to both
 * business_flows.edited_texts (so the override survives a later
 * re-apply, per apply-pack.ts) and the live flow_nodes.config (so it
 * takes effect immediately, without waiting for a re-apply).
 *
 * Known v1 gap (STATUS.md): one override value replaces the field
 * for every language at once — apply-pack.ts's override model has no
 * per-language key yet, so this route doesn't invent one either.
 */

const OVERRIDE_KEY = /^[^.]+\.(text|prompt_text|caption|button_label|retry_text)$/;

const bodySchema = z.object({
  businessId: z.string().uuid().optional(),
  overrides: z.record(z.string().regex(OVERRIDE_KEY), z.string()),
});

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = bodySchema.safeParse(await request.json().catch(() => ({})));
  if (!body.success) {
    return NextResponse.json({ error: body.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }
  if (Object.keys(body.data.overrides).length === 0) {
    return NextResponse.json({ error: "No overrides given" }, { status: 400 });
  }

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

  const nextEditedTexts = { ...row.edited_texts, ...body.data.overrides };
  const { error: bfErr } = await admin.from("business_flows").update({ edited_texts: nextEditedTexts }).eq("id", id);
  if (bfErr) return NextResponse.json({ error: bfErr.message }, { status: 500 });

  if (row.flow_id) {
    const nodeKeys = Array.from(new Set(Object.keys(body.data.overrides).map((k) => k.slice(0, k.lastIndexOf(".")))));
    const { data: nodes } = await admin
      .from("flow_nodes")
      .select("id, node_key, config")
      .eq("flow_id", row.flow_id)
      .in("node_key", nodeKeys);
    for (const node of (nodes ?? []) as Array<{ id: string; node_key: string; config: Record<string, unknown> }>) {
      const patch: Record<string, unknown> = { ...node.config };
      for (const [key, value] of Object.entries(body.data.overrides)) {
        const [nodeKey, configKey] = [key.slice(0, key.lastIndexOf(".")), key.slice(key.lastIndexOf(".") + 1)];
        if (nodeKey === node.node_key) patch[configKey] = value;
      }
      await admin.from("flow_nodes").update({ config: patch }).eq("id", node.id);
    }
  }

  return NextResponse.json({ ok: true, editedTexts: nextEditedTexts });
}
