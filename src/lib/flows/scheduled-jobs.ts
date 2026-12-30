/**
 * Cron drain for `flow_scheduled_jobs` (migration 061) — the `wait`
 * and `schedule_template` node types' delayed jobs. Hit by a cron-
 * triggered API route (not a new always-on process — see
 * INDUSTRY_FLOW_PACKS.md ADDENDUM point 7), same "claim via a
 * conditional UPDATE" pattern as runAutomationsCron
 * (src/lib/automations/engine.ts) rather than a literal
 * `SELECT ... FOR UPDATE SKIP LOCKED`, which Supabase's PostgREST
 * client has no way to issue directly.
 */

import { supabaseAdmin } from "./admin-client";
import { resumeFlowRunAfterWait } from "./wait-scheduler";
import { engineSendTemplate } from "@/lib/automations/meta-send";
import { isConversationWithinServiceWindow } from "./service-window";

type AdminClient = ReturnType<typeof supabaseAdmin>;

interface ScheduledJobRow {
  id: string;
  business_id: string;
  flow_run_id: string;
  contact_id: string | null;
  kind: "wait" | "schedule_template";
  payload: Record<string, unknown>;
  attempts: number;
}

const MAX_ATTEMPTS = 3;

/**
 * Cancels every still-pending job (wait or schedule_template) for one
 * flow run — shared by engine.ts's "reply while at a wait node" path
 * and Part D4's "lead moved to Won/Lost" path (INDUSTRY_FLOW_PACKS.md
 * Part C's flagged gap: a `schedule_template` follow-up isn't tied to
 * a `wait` node, so it keeps sending after the run has effectively
 * ended unless something cancels it explicitly). Not wired to every
 * inbound reply — only to a lead's own stage change — see
 * INDUSTRY_FLOW_PACKS.md Part D4 and STATUS.md for the narrower scope
 * kept here vs. the broader "cancel on any reply" idea floated in
 * Part C, which would be a webhook-level behavior change, not this.
 */
export async function cancelPendingJobsForFlowRun(db: AdminClient, flowRunId: string): Promise<void> {
  await db.from("flow_scheduled_jobs").update({ status: "cancelled" }).eq("flow_run_id", flowRunId).eq("status", "pending");
}

export async function runFlowScheduledJobsCron(now: Date = new Date()): Promise<{ processed: number }> {
  const db = supabaseAdmin();
  const { data: due, error } = await db
    .from("flow_scheduled_jobs")
    .select("*")
    .eq("status", "pending")
    .lte("run_at", now.toISOString())
    .order("run_at", { ascending: true })
    .limit(50);
  if (error) throw new Error(error.message);
  if (!due?.length) return { processed: 0 };

  let processed = 0;
  for (const row of due as ScheduledJobRow[]) {
    const { data: claim } = await db
      .from("flow_scheduled_jobs")
      .update({ status: "running" })
      .eq("id", row.id)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();
    if (!claim) continue;

    try {
      if (row.kind === "wait") {
        await runWaitJob(db, row);
      } else {
        await runScheduleTemplateJob(db, row);
      }
      await db.from("flow_scheduled_jobs").update({ status: "done" }).eq("id", row.id);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const attempts = row.attempts + 1;
      await db
        .from("flow_scheduled_jobs")
        .update({
          status: attempts >= MAX_ATTEMPTS ? "failed" : "pending",
          attempts,
          last_error: message,
        })
        .eq("id", row.id);
    }
    processed++;
  }
  return { processed };
}

async function runWaitJob(db: AdminClient, row: ScheduledJobRow): Promise<void> {
  const { data: run } = await db
    .from("flow_runs")
    .select("conversation_id, status")
    .eq("id", row.flow_run_id)
    .maybeSingle();
  const conversationId = (run as { conversation_id?: string } | null)?.conversation_id;
  const status = (run as { status?: string } | null)?.status;
  if (status !== "active") return; // ended or moved on already

  // A `wait` that resolves outside the 24h window would otherwise
  // hand off to whatever the pack author put next and let it fail
  // against Meta's free-form-send restriction — better to log and
  // stop cleanly than attempt a send we already know will be
  // rejected. Full window-awareness for every ordinary in-flow
  // auto-advance is a known gap, not solved here — see this
  // function's header and the PR report.
  if (conversationId && !(await isConversationWithinServiceWindow(db, conversationId))) {
    throw new Error("wait resumed outside the 24h service window — next step needs a template, not free text");
  }
  await resumeFlowRunAfterWait(row.flow_run_id);
}

async function runScheduleTemplateJob(db: AdminClient, row: ScheduledJobRow): Promise<void> {
  if (!row.contact_id) return;
  const { data: run } = await db
    .from("flow_runs")
    .select("conversation_id, user_id")
    .eq("id", row.flow_run_id)
    .maybeSingle();
  const conversationId = (run as { conversation_id?: string } | null)?.conversation_id;
  const userId = (run as { user_id?: string } | null)?.user_id;
  if (!conversationId || !userId) return;

  const templateKey = row.payload.template_key as string;
  const { data: template } = await db
    .from("message_templates")
    .select("name, language, status")
    .eq("user_id", userId)
    .eq("name", templateKey)
    .maybeSingle();
  const row2 = template as { name?: string; language?: string; status?: string } | null;
  if (!row2 || row2.status !== "Approved") {
    throw new Error(`template '${templateKey}' is not Approved — skipping send`);
  }
  const variables = (row.payload.variables as Record<string, unknown>) ?? {};
  await engineSendTemplate({
    userId,
    conversationId,
    contactId: row.contact_id,
    templateName: row2.name!,
    language: row2.language?.replace("_", "-"),
    params: Object.values(variables).map((v) => String(v)),
  });
}
