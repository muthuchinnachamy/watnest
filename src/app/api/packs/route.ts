import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireBusinessRoleAccess } from "@/lib/business/access";
import { listPacks } from "@/lib/packs";

/**
 * GET /api/packs — Part D1's pack picker: summaries only (full
 * templates/offers/flow steps load from GET /api/packs/[key] once the
 * owner opens one, so this list stays small).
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

  const packs = listPacks().map((p) => ({
    key: p.key,
    name: p.name,
    description: p.description,
    icon: p.icon,
    isLeadBusiness: p.isLeadBusiness,
    flowCount: p.definition.flows.length,
    templateCount: p.templates.length,
  }));
  return NextResponse.json({ packs });
}
