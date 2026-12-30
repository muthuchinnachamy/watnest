import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Isolates runFlowScheduledJobsCron's own claim/status-transition
 * logic (the regression-prone part: the "UPDATE-by-id-and-status"
 * claim, and the attempts/failed bookkeeping) from the heavier real
 * work (engine.ts's resumeFlowRunAfterWait, the real Meta template
 * send) — those get their own thin fakes/spies here rather than a
 * second full fake-DB exercise.
 */

let currentDb: ReturnType<typeof makeFakeDb>;

vi.mock("./admin-client", () => ({
  supabaseAdmin: () => currentDb,
}));

const resumeFlowRunAfterWait = vi.fn(async (..._args: unknown[]) => {});
vi.mock("./wait-scheduler", () => ({
  resumeFlowRunAfterWait: (...args: unknown[]) => resumeFlowRunAfterWait(...args),
}));

const isConversationWithinServiceWindow = vi.fn(async (..._args: unknown[]) => true);
vi.mock("./service-window", () => ({
  isConversationWithinServiceWindow: (...args: unknown[]) => isConversationWithinServiceWindow(...args),
}));

const engineSendTemplate = vi.fn(async (..._args: unknown[]) => ({ whatsapp_message_id: "wamid.TEST" }));
vi.mock("@/lib/automations/meta-send", () => ({
  engineSendTemplate: (...args: unknown[]) => engineSendTemplate(...args),
}));

type Row = Record<string, unknown>;

function selectBuilder(rows: Row[]) {
  const filters: Array<["eq" | "lte", string, unknown]> = [];
  const apply = () =>
    rows.filter((r) =>
      filters.every(([kind, col, val]) =>
        kind === "lte" ? new Date(r[col] as string).getTime() <= new Date(val as string).getTime() : r[col] === val,
      ),
    );
  const builder = {
    eq: (col: string, val: unknown) => {
      filters.push(["eq", col, val]);
      return builder;
    },
    lte: (col: string, val: unknown) => {
      filters.push(["lte", col, val]);
      return builder;
    },
    order: () => builder,
    limit: async (n: number) => ({ data: apply().slice(0, n), error: null }),
    maybeSingle: async () => ({ data: apply()[0] ?? null, error: null }),
  };
  return builder;
}

function updateBuilder(rows: Row[], patch: Row) {
  const filters: Array<[string, unknown]> = [];
  const applyAndPatch = () => {
    const matched = rows.filter((r) => filters.every(([c, v]) => r[c] === v));
    matched.forEach((r) => Object.assign(r, patch));
    return matched;
  };
  const obj = {
    eq: (col: string, val: unknown) => {
      filters.push([col, val]);
      return obj;
    },
    select: () => ({
      maybeSingle: async () => {
        const matched = applyAndPatch();
        return { data: matched[0] ? { id: matched[0].id } : null, error: null };
      },
    }),
    then: (resolve: (v: { error: null }) => void) => {
      applyAndPatch();
      resolve({ error: null });
    },
  };
  return obj;
}

function makeFakeDb(tables: Record<string, Row[]>) {
  return {
    from: (table: string) => ({
      select: () => selectBuilder(tables[table]),
      update: (patch: Row) => updateBuilder(tables[table], patch),
    }),
  };
}

const { runFlowScheduledJobsCron, cancelPendingJobsForFlowRun } = await import("./scheduled-jobs");

function baseJob(overrides: Row = {}): Row {
  return {
    id: "job-1",
    business_id: "biz-1",
    flow_run_id: "run-1",
    contact_id: "contact-1",
    kind: "wait",
    payload: {},
    status: "pending",
    attempts: 0,
    run_at: new Date(Date.now() - 1000).toISOString(),
    last_error: null,
    ...overrides,
  };
}

beforeEach(() => {
  resumeFlowRunAfterWait.mockClear();
  isConversationWithinServiceWindow.mockClear().mockResolvedValue(true);
  engineSendTemplate.mockClear();
});

describe("runFlowScheduledJobsCron", () => {
  it("does nothing when no job is due", async () => {
    currentDb = makeFakeDb({ flow_scheduled_jobs: [], flow_runs: [], message_templates: [] });
    const result = await runFlowScheduledJobsCron();
    expect(result).toEqual({ processed: 0 });
  });

  it("resumes an active run for a due wait job inside the service window, then marks it done", async () => {
    const job = baseJob();
    currentDb = makeFakeDb({
      flow_scheduled_jobs: [job],
      flow_runs: [{ id: "run-1", conversation_id: "conv-1", status: "active" }],
      message_templates: [],
    });
    const result = await runFlowScheduledJobsCron();
    expect(result.processed).toBe(1);
    expect(resumeFlowRunAfterWait).toHaveBeenCalledWith("run-1");
    expect(job.status).toBe("done");
  });

  it("skips (but still marks done) a wait job whose run already ended", async () => {
    const job = baseJob();
    currentDb = makeFakeDb({
      flow_scheduled_jobs: [job],
      flow_runs: [{ id: "run-1", conversation_id: "conv-1", status: "completed" }],
      message_templates: [],
    });
    await runFlowScheduledJobsCron();
    expect(resumeFlowRunAfterWait).not.toHaveBeenCalled();
    expect(job.status).toBe("done");
  });

  it("fails a wait job that resolves outside the 24h service window, incrementing attempts", async () => {
    isConversationWithinServiceWindow.mockResolvedValue(false);
    const job = baseJob();
    currentDb = makeFakeDb({
      flow_scheduled_jobs: [job],
      flow_runs: [{ id: "run-1", conversation_id: "conv-1", status: "active" }],
      message_templates: [],
    });
    await runFlowScheduledJobsCron();
    expect(resumeFlowRunAfterWait).not.toHaveBeenCalled();
    expect(job.status).toBe("pending"); // below MAX_ATTEMPTS, so retried
    expect(job.attempts).toBe(1);
    expect(job.last_error).toMatch(/24h service window/);
  });

  it("marks a job failed (not retried) once it hits MAX_ATTEMPTS", async () => {
    isConversationWithinServiceWindow.mockResolvedValue(false);
    const job = baseJob({ attempts: 2 }); // this failure will be the 3rd
    currentDb = makeFakeDb({
      flow_scheduled_jobs: [job],
      flow_runs: [{ id: "run-1", conversation_id: "conv-1", status: "active" }],
      message_templates: [],
    });
    await runFlowScheduledJobsCron();
    expect(job.status).toBe("failed");
    expect(job.attempts).toBe(3);
  });

  it("sends an approved template for a due schedule_template job", async () => {
    const job = baseJob({ kind: "schedule_template", payload: { template_key: "festival_sale", variables: { name: "Asha" } } });
    currentDb = makeFakeDb({
      flow_scheduled_jobs: [job],
      flow_runs: [{ id: "run-1", conversation_id: "conv-1", user_id: "user-1" }],
      message_templates: [{ user_id: "user-1", name: "festival_sale", language: "en_US", status: "Approved" }],
    });
    const result = await runFlowScheduledJobsCron();
    expect(result.processed).toBe(1);
    expect(engineSendTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ templateName: "festival_sale", contactId: "contact-1", params: ["Asha"] }),
    );
    expect(job.status).toBe("done");
  });

  it("fails a schedule_template job whose template isn't Approved yet", async () => {
    const job = baseJob({ kind: "schedule_template", payload: { template_key: "festival_sale" } });
    currentDb = makeFakeDb({
      flow_scheduled_jobs: [job],
      flow_runs: [{ id: "run-1", conversation_id: "conv-1", user_id: "user-1" }],
      message_templates: [{ user_id: "user-1", name: "festival_sale", language: "en_US", status: "Pending" }],
    });
    await runFlowScheduledJobsCron();
    expect(engineSendTemplate).not.toHaveBeenCalled();
    expect(job.status).toBe("pending");
    expect(job.last_error).toMatch(/not Approved/);
  });

  it("never claims a job another worker already claimed (status no longer pending)", async () => {
    const job = baseJob({ status: "running" }); // simulate: already claimed
    currentDb = makeFakeDb({
      flow_scheduled_jobs: [job],
      flow_runs: [],
      message_templates: [],
    });
    // The due-select only looks at status='pending', so a 'running' row
    // is never even selected — processed stays 0 and nothing is touched.
    const result = await runFlowScheduledJobsCron();
    expect(result.processed).toBe(0);
    expect(resumeFlowRunAfterWait).not.toHaveBeenCalled();
  });
});

describe("cancelPendingJobsForFlowRun", () => {
  it("cancels only the pending jobs for that flow run, leaving other runs and non-pending jobs alone", async () => {
    const target = baseJob({ id: "job-1", flow_run_id: "run-1", status: "pending" });
    const alreadyDone = baseJob({ id: "job-2", flow_run_id: "run-1", status: "done" });
    const otherRun = baseJob({ id: "job-3", flow_run_id: "run-2", status: "pending" });
    const db = makeFakeDb({ flow_scheduled_jobs: [target, alreadyDone, otherRun] });
    await cancelPendingJobsForFlowRun(db as unknown as Parameters<typeof cancelPendingJobsForFlowRun>[0], "run-1");
    expect(target.status).toBe("cancelled");
    expect(alreadyDone.status).toBe("done");
    expect(otherRun.status).toBe("pending");
  });
});
