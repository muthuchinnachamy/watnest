import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireBusinessRoleAccess } from "@/lib/business/access";
import { getPack } from "@/lib/packs";

/** GET /api/packs/[key] — the full manifest for the preview/apply page. */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const businessId = new URL(request.url).searchParams.get("businessId");
  const caller = await requireBusinessRoleAccess(supabase, user, businessId);
  if (!caller) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { key } = await params;
  const pack = getPack(key);
  if (!pack) return NextResponse.json({ error: "Unknown pack" }, { status: 404 });

  return NextResponse.json({ pack });
}
