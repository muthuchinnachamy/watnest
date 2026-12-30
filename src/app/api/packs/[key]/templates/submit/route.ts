import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/admin/admin-client";
import { requireAction } from "@/lib/business/access";
import { getWhatsAppClient } from "@/lib/whatsapp/account-resolver";
import { writeAuditLog } from "@/lib/audit/log";
import { getPack } from "@/lib/packs";
import { submitPackTemplates } from "@/lib/packs/submit-templates";

/**
 * POST /api/packs/[key]/templates/submit — Part D1's bulk Meta
 * template submit, with a per-template-per-language status the UI
 * renders as the Pending/Approved/Rejected table; omitting
 * `templateKeys` submits every template the pack declares (used by
 * "fix and resubmit" to retry just the ones that failed).
 */

const bodySchema = z.object({
  businessId: z.string().uuid().optional(),
  templateKeys: z.array(z.string()).optional(),
});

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

  const caller = await requireAction(supabase, user, "templates.manage", body.data.businessId ?? null);
  if (!caller) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const admin = supabaseAdmin();

  let wabaId: string;
  let accessToken: string;
  try {
    const client = await getWhatsAppClient(admin, { businessId: caller.businessId });
    if (!client.wabaId) {
      return NextResponse.json({ error: "This business has no WABA id yet — connect a number first." }, { status: 400 });
    }
    wabaId = client.wabaId;
    accessToken = client.token;
  } catch {
    return NextResponse.json(
      { error: "WhatsApp not configured. Connect your WhatsApp Business account in Settings first." },
      { status: 400 },
    );
  }

  const results = await submitPackTemplates({
    db: admin,
    userId: caller.userId,
    businessId: caller.businessId,
    wabaId,
    accessToken,
    appId: process.env.META_APP_ID,
    pack,
    templateKeys: body.data.templateKeys,
  });

  await writeAuditLog(admin, {
    actorUserId: caller.userId,
    actorEmail: user.email ?? null,
    actorRole: caller.isPlatformAdmin ? "platform_admin" : "owner",
    action: "pack_templates_submitted",
    businessId: caller.businessId,
    targetType: "message_templates",
    targetId: null,
    metadata: { packKey: pack.key, results },
  });

  return NextResponse.json({ results });
}
