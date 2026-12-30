import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/admin/admin-client";
import { requireAction } from "@/lib/business/access";
import { loadOwnedBusinessFlow } from "@/lib/packs/business-flow-access";
import { getWhatsAppClient } from "@/lib/whatsapp/account-resolver";
import { sendTextMessage } from "@/lib/whatsapp/meta-api";
import { isValidE164 } from "@/lib/whatsapp/phone-utils";

/**
 * POST /api/business-flows/[id]/test — D2's "Test on my phone": sends
 * the flow's first step's text directly to businesses.owner_notify_
 * phone (migration 061), bypassing the engine entirely (no flow_run,
 * no contact) since this is a one-off preview send, not a real
 * conversation.
 */

const bodySchema = z.object({ businessId: z.string().uuid().optional() });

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
  if (!row.flow_id) return NextResponse.json({ error: "This flow has no compiled steps yet." }, { status: 409 });

  const { data: business } = await admin
    .from("businesses")
    .select("owner_notify_phone")
    .eq("id", caller.businessId)
    .maybeSingle();
  const phone = (business as { owner_notify_phone?: string | null } | null)?.owner_notify_phone ?? null;
  if (!phone || !isValidE164(phone)) {
    return NextResponse.json(
      { error: "Set your WhatsApp test number (owner_notify_phone) in Settings first." },
      { status: 400 },
    );
  }

  const { data: flow } = await admin.from("flows").select("entry_node_id").eq("id", row.flow_id).maybeSingle();
  const entryNodeId = (flow as { entry_node_id?: string | null } | null)?.entry_node_id ?? null;
  if (!entryNodeId) return NextResponse.json({ error: "This flow has no entry step yet." }, { status: 409 });

  const { data: node } = await admin
    .from("flow_nodes")
    .select("config")
    .eq("flow_id", row.flow_id)
    .eq("node_key", entryNodeId)
    .maybeSingle();
  const config = (node as { config?: Record<string, unknown> } | null)?.config ?? {};
  const text =
    (config.text as string | undefined) ??
    (config.prompt_text as string | undefined) ??
    (config.caption as string | undefined) ??
    "(This flow's first step has no plain text to preview — open it in the pack preview instead.)";

  try {
    const client = await getWhatsAppClient(admin, { businessId: caller.businessId });
    await sendTextMessage({ phoneNumberId: client.phoneNumberId, accessToken: client.token, to: phone, text });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Send failed" }, { status: 502 });
  }

  return NextResponse.json({ ok: true, sentTo: phone });
}
