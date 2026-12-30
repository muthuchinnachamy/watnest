/**
 * Flow runner — resumes a run suspended at a `wait` node once its
 * scheduled job fires. Called by scheduled-jobs.ts's cron drain, not
 * by the webhook. Split out of engine.ts (2026-12-30 refactor, no
 * behavior change) into its own file since it's a distinct entry
 * point (time-driven, not inbound-message-driven) from everything
 * else in engine.ts.
 */

import { supabaseAdmin } from "./admin-client";
import { loadAllNodes } from "./session-store";
import { advanceFromNodeKey } from "./advance-loop";
import type { FlowRunRow } from "./types";

/**
 * A no-op when the run already ended or moved on (the customer
 * replied in the meantime, which cancels the job — see engine.ts's
 * handleReplyForActiveRun's wait branch — but a job already claimed
 * by the cron right as that happens can still reach here once), or
 * when `current_node_key` isn't a `wait` node at all (same race,
 * belt-and-suspenders).
 */
export async function resumeFlowRunAfterWait(flowRunId: string): Promise<void> {
  const db = supabaseAdmin();
  const { data: run } = await db.from("flow_runs").select("*").eq("id", flowRunId).maybeSingle();
  const runRow = run as FlowRunRow | null;
  if (!runRow || runRow.status !== "active" || !runRow.current_node_key) return;
  const nodes = await loadAllNodes(db, runRow.flow_id);
  const waitNode = nodes.get(runRow.current_node_key);
  if (!waitNode || waitNode.node_type !== "wait") return;
  const nextKey = (waitNode.config as { next_node_key?: string }).next_node_key;
  if (!nextKey) return;
  await advanceFromNodeKey(db, runRow, nextKey, nodes);
}
