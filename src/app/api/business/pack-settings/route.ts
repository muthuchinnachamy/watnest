import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/admin/admin-client";
import { requireAction } from "@/lib/business/access";
import {
  loadPackSettings,
  savePackSettings,
  validatePackSettingsInput,
  PackSettingsValidationError,
} from "@/lib/business/pack-settings";

const inputSchema = z.object({
  businessId: z.string().uuid().optional(),
  ownerNotifyPhone: z.string().nullable(),
  languages: z.array(z.string()),
  upiId: z.string().nullable(),
  upiQrAssetUrl: z.string().nullable(),
  storeAddress: z.string().nullable(),
  mapsLink: z.string().nullable(),
  timings: z.string().nullable(),
  deliveryAreas: z.array(z.string()),
  realEstateBudgetRanges: z.array(z.string()),
  realEstateLocations: z.array(z.string()),
});

/** GET /api/business/pack-settings?businessId=... — Part D3's
 *  Settings → Business panel: owner_notify_phone, UPI, store
 *  address/maps/timings, delivery areas, real-estate choice lists. */
export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const requestedBusinessId = request.nextUrl.searchParams.get("businessId");
  const caller = await requireAction(supabase, user, "business.settings", requestedBusinessId);
  if (!caller) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const db = supabaseAdmin();
  const settings = await loadPackSettings(db, caller.businessId);
  return NextResponse.json({ settings });
}

/** POST /api/business/pack-settings — save the Business panel. */
export async function POST(request: NextRequest) {
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const caller = await requireAction(supabase, user, "business.settings", parsed.data.businessId ?? null);
  if (!caller) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let settings;
  try {
    settings = validatePackSettingsInput(parsed.data);
  } catch (err) {
    if (err instanceof PackSettingsValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    throw err;
  }

  const db = supabaseAdmin();
  await savePackSettings(db, caller.businessId, settings);
  return NextResponse.json({ success: true, settings });
}
