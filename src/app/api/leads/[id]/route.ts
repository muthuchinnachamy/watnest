import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/admin/admin-client";
import { requireAction } from "@/lib/business/access";
import { isTerminalLeadStage } from "@/lib/packs/lead-stages";
import { cancelPendingJobsForFlowRun } from "@/lib/flows/scheduled-jobs";

const bodySchema = z.object({ stage: z.string().min(1), businessId: z.string().uuid().optional() });

/**
 * PATCH /api/leads/[id] — Part D4's stage change. Moving a lead to a
 * terminal stage (Won/Lost/Completed — lead-stages.ts) cancels any
 * `schedule_template`/`wait` job still pending for the flow run that
 * produced it (INDUSTRY_FLOW_PACKS.md Part C's flagged gap: those
 * jobs aren't tied to a `wait` node, so nothing else stops them once
 * the deal is decided). Scoped to just this lead's own flow_run_id —
 * not every pending job for the contact — see scheduled-jobs.ts's
 * cancelPendingJobsForFlowRun doc comment for why that's the
 * deliberate scope, not "cancel on any reply."
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const caller = await requireAction(supabase, user, "contacts.write", parsed.data.businessId ?? null);
  if (!caller) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const db = supabaseAdmin();
  const { data: lead } = await db.from("leads").select("id, business_id, flow_run_id").eq("id", id).maybeSingle();
  if (!lead || lead.business_id !== caller.businessId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { error } = await db.from("leads").update({ pack_stage: parsed.data.stage }).eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  let cancelledFollowUps = false;
  if (isTerminalLeadStage(parsed.data.stage) && lead.flow_run_id) {
    await cancelPendingJobsForFlowRun(db, lead.flow_run_id);
    cancelledFollowUps = true;
  }

  return NextResponse.json({ success: true, cancelledFollowUps });
}
