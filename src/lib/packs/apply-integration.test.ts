/**
 * End-to-end sanity check: every flow in every registered industry
 * pack (INDUSTRY_FLOW_PACKS.md Part C) actually compiles and applies
 * through the real `applyPackFlow` pipeline — not just the static
 * shape checks in `index.test.ts`. Catches anything
 * `validatePackFlow` doesn't (tag resolution, `compilePackStep`'s own
 * per-step-type compilation, flow_nodes insert shape).
 */

import { describe, expect, it } from "vitest";
import { applyPackFlow } from "@/lib/flows/apply-pack";
import { listPacks } from "./index";

/** Same minimal fake Supabase query-builder slice as
 *  `src/lib/flows/apply-pack.test.ts` — duplicated rather than
 *  imported since that file doesn't export it and this is the only
 *  other place that needs it. */
function makeFakeDb() {
  const tables: Record<string, Record<string, unknown>[]> = {
    business_flows: [],
    flows: [],
    flow_nodes: [],
    tags: [],
  };
  let idCounter = 0;
  const nextId = () => `id-${(idCounter += 1)}`;

  function from(table: string) {
    const rows = tables[table];
    let filters: [string, unknown][] = [];
    const matches = (row: Record<string, unknown>) => filters.every(([k, v]) => row[k] === v);

    const builder = {
      select: (_cols: string) => builder,
      eq: (col: string, val: unknown) => {
        filters = [...filters, [col, val]];
        return builder;
      },
      maybeSingle: async () => {
        const hit = rows.find(matches) ?? null;
        return { data: hit, error: null };
      },
      single: async () => {
        const hit = rows.find(matches) ?? null;
        return { data: hit, error: hit ? null : { message: "not found" } };
      },
      insert: (row: Record<string, unknown> | Record<string, unknown>[]) => {
        const toInsert = Array.isArray(row) ? row : [row];
        const withIds = toInsert.map((r) => ({ id: nextId(), ...r }));
        rows.push(...withIds);
        const last = withIds[withIds.length - 1];
        return {
          select: (_cols: string) => ({
            single: async () => ({ data: last, error: null }),
          }),
          then: (resolve: (v: { data: null; error: null }) => void) => resolve({ data: null, error: null }),
        };
      },
      update: (patch: Record<string, unknown>) => ({
        eq: async (col: string, val: unknown) => {
          for (const r of rows) {
            if (r[col] === val) Object.assign(r, patch);
          }
          return { error: null };
        },
      }),
      delete: () => ({
        eq: async (col: string, val: unknown) => {
          const keep = rows.filter((r) => r[col] !== val);
          rows.length = 0;
          rows.push(...keep);
          return { error: null };
        },
      }),
      upsert: async (row: Record<string, unknown>, _opts: { onConflict: string }) => {
        const existing = rows.find((r) => r.business_id === row.business_id && r.flow_key === row.flow_key);
        if (existing) Object.assign(existing, row);
        else rows.push({ id: nextId(), ...row });
        return { error: null };
      },
    };
    return builder;
  }

  return { from, tables } as unknown as import("@supabase/supabase-js").SupabaseClient & { tables: typeof tables };
}

describe("industry packs apply cleanly through the real apply-pack.ts pipeline", () => {
  for (const pack of listPacks()) {
    for (const flow of pack.definition.flows) {
      it(`${pack.key} / ${flow.key} applies with no issues and writes its full node graph`, async () => {
        const db = makeFakeDb();
        const result = await applyPackFlow({
          db,
          userId: "user-1",
          businessId: "biz-1",
          packKey: pack.key,
          flow,
          active: true,
          definitionVersion: 1,
        });
        expect(result.ok, result.ok ? "" : JSON.stringify((result as { issues: unknown }).issues)).toBe(true);
        if (!result.ok) return;

        const nodes = db.tables.flow_nodes.filter((n) => n.flow_id === result.flowId);
        expect(nodes.length).toBeGreaterThanOrEqual(flow.steps.length);

        // Re-applying the same flow must stay idempotent: same flow
        // row (by id), node count unchanged.
        const second = await applyPackFlow({
          db,
          userId: "user-1",
          businessId: "biz-1",
          packKey: pack.key,
          flow,
          active: true,
          definitionVersion: 1,
        });
        expect(second.ok).toBe(true);
        if (second.ok) expect(second.flowId).toBe(result.flowId);
        const nodesAfter = db.tables.flow_nodes.filter((n) => n.flow_id === result.flowId);
        expect(nodesAfter.length).toBe(nodes.length);
        expect(db.tables.flows.filter((f) => f.id === result.flowId)).toHaveLength(1);
      });
    }
  }
});
