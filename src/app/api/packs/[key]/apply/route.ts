import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/admin/admin-client";
import { requireAction } from "@/lib/business/access";
import { writeAuditLog } from "@/lib/audit/log";
import { getPack } from "@/lib/packs";
import { applyPackFlow } from "@/lib/flows/apply-pack";

/**
 * POST /api/packs/[key]/apply — Part D1's idempotent "Apply":
 * compiles every flow the pack declares (via apply-pack.ts, which is
 * already idempotent per business_id+flow_key) and provisions the
 * pack's catalog categories into product_categories (idempotent via
 * its own (business_id, key) upsert). Re-applying never duplicates.
 *
 * Offers, quick replies and lead stages are NOT written to any table
 * here — there is no `offers`/`quick_replies` table in the schema
 * (send_offer already issues the business's single consent_settings
 * coupon regardless of offer_key, and lead stages are free-text on
 * `leads.pack_stage`, no master list needed). See STATUS.md.
 */

const DEFINITION_VERSION = 1;

const bodySchema = z.object({ businessId: z.string().uuid().optional() });

function slugifyCategory(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const pack = getPack(key);
  if (!pack) return NextResponse.json({ error: "Unknown pack" }, { status: 404 });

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

  const flowResults: Array<{ flowKey: string; ok: boolean; flowId?: string; issues?: unknown }> = [];
  for (const flow of pack.definition.flows) {
    // A re-apply must not silently flip a flow the owner already
    // toggled off (D2) back on — only a first-ever apply uses the
    // pack's own default.
    const { data: existing } = await admin
      .from("business_flows")
      .select("active")
      .eq("business_id", caller.businessId)
      .eq("flow_key", flow.key)
      .maybeSingle();
    const active = (existing as { active?: boolean } | null)?.active ?? flow.active_default;

    const result = await applyPackFlow({
      db: admin,
      userId: caller.userId,
      businessId: caller.businessId,
      packKey: pack.key,
      flow,
      active,
      definitionVersion: DEFINITION_VERSION,
    });
    flowResults.push(
      result.ok
        ? { flowKey: flow.key, ok: true, flowId: result.flowId }
        : { flowKey: flow.key, ok: false, issues: result.issues },
    );
  }

  let categoriesUpserted = 0;
  if (pack.catalogCategories.length > 0) {
    const rows = pack.catalogCategories.map((name, i) => ({
      business_id: caller.businessId,
      key: slugifyCategory(name),
      name_en: name,
      name_ta: name,
      sort_order: i,
    }));
    const { error: catErr } = await admin.from("product_categories").upsert(rows, { onConflict: "business_id,key" });
    if (!catErr) categoriesUpserted = rows.length;
  }

  await admin.from("businesses").update({ industry: pack.key }).eq("id", caller.businessId);

  await writeAuditLog(admin, {
    actorUserId: caller.userId,
    actorEmail: user.email ?? null,
    actorRole: caller.isPlatformAdmin ? "platform_admin" : "owner",
    action: "pack_applied",
    businessId: caller.businessId,
    targetType: "businesses",
    targetId: caller.businessId,
    metadata: { packKey: pack.key, flowResults },
  });

  const allOk = flowResults.every((r) => r.ok);
  return NextResponse.json({ ok: allOk, flows: flowResults, categoriesUpserted }, { status: allOk ? 200 : 207 });
}
