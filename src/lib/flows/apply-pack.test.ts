import { describe, it, expect, beforeEach } from "vitest";
import { applyPackFlow } from "./apply-pack";
import type { PackFlow } from "./pack-schema";

/**
 * Minimal in-memory fake of the slice of the Supabase query builder
 * apply-pack.ts actually uses: .select/.eq/.maybeSingle,
 * .insert/.select/.single, .update/.eq, .delete/.eq, .upsert. Good
 * enough to exercise the real idempotency/edited-texts logic without
 * a live DB.
 */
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
          then: (resolve: (v: { data: null; error: null }) => void) =>
            resolve({ data: null, error: null }),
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
        const existing = rows.find(
          (r) => r.business_id === row.business_id && r.flow_key === row.flow_key,
        );
        if (existing) Object.assign(existing, row);
        else rows.push({ id: nextId(), ...row });
        return { error: null };
      },
    };
    return builder;
  }

  return { from, tables } as unknown as import("@supabase/supabase-js").SupabaseClient & {
    tables: typeof tables;
  };
}

const baseFlow: PackFlow = {
  key: "test_flow",
  name: { en: "Test", ta: "சோதனை" },
  trigger: { type: "first_message" },
  active_default: true,
  steps: [
    { id: "s1", type: "send_text", text: { en: "Hi", ta: "வணக்கம்" }, next: "s2" },
    { id: "s2", type: "end" },
  ],
};

describe("applyPackFlow", () => {
  let db: ReturnType<typeof makeFakeDb>;

  beforeEach(() => {
    db = makeFakeDb();
  });

  it("creates a flows row and compiled flow_nodes rows on first apply", async () => {
    const result = await applyPackFlow({
      db,
      userId: "user-1",
      businessId: "biz-1",
      packKey: "dress_shop",
      flow: baseFlow,
      active: true,
      definitionVersion: 1,
    });
    expect(result.ok).toBe(true);
    expect(db.tables.flows).toHaveLength(1);
    expect(db.tables.flows[0].status).toBe("active");
    expect(db.tables.flow_nodes.map((n) => n.node_key).sort()).toEqual(["s1", "s2"]);
    expect(db.tables.business_flows).toHaveLength(1);
  });

  it("re-applying updates the same flows row rather than creating a second one", async () => {
    await applyPackFlow({
      db, userId: "user-1", businessId: "biz-1", packKey: "dress_shop", flow: baseFlow, active: true, definitionVersion: 1,
    });
    const firstFlowId = db.tables.flows[0].id;
    await applyPackFlow({
      db, userId: "user-1", businessId: "biz-1", packKey: "dress_shop", flow: baseFlow, active: true, definitionVersion: 2,
    });
    expect(db.tables.flows).toHaveLength(1);
    expect(db.tables.flows[0].id).toBe(firstFlowId);
    expect(db.tables.business_flows[0].definition_version).toBe(2);
  });

  it("preserves an owner's edited text across a re-apply", async () => {
    await applyPackFlow({
      db, userId: "user-1", businessId: "biz-1", packKey: "dress_shop", flow: baseFlow, active: true, definitionVersion: 1,
    });
    // Simulate the owner editing s1's text via the builder UI.
    db.tables.business_flows[0].edited_texts = { "s1.text": "Welcome, owner's own words!" };

    await applyPackFlow({
      db, userId: "user-1", businessId: "biz-1", packKey: "dress_shop", flow: baseFlow, active: true, definitionVersion: 2,
    });

    const s1 = db.tables.flow_nodes.find((n) => n.node_key === "s1");
    expect((s1?.config as { text: string }).text).toBe("Welcome, owner's own words!");
  });

  it("rejects a flow that fails structural validation without writing anything", async () => {
    const broken: PackFlow = {
      ...baseFlow,
      steps: [{ id: "s1", type: "send_text", text: { en: "Hi", ta: "வணக்கம்" }, next: "missing" }],
    };
    const result = await applyPackFlow({
      db, userId: "user-1", businessId: "biz-1", packKey: "dress_shop", flow: broken, active: true, definitionVersion: 1,
    });
    expect(result.ok).toBe(false);
    expect(db.tables.flows).toHaveLength(0);
  });

  it("scopes tags per business and reuses an existing one by name", async () => {
    const flowWithTag: PackFlow = {
      ...baseFlow,
      steps: [
        { id: "s1", type: "tag_contact", tag: "hot", next: "s2" },
        { id: "s2", type: "end" },
      ],
    };
    await applyPackFlow({
      db, userId: "user-1", businessId: "biz-1", packKey: "real_estate", flow: flowWithTag, active: true, definitionVersion: 1,
    });
    expect(db.tables.tags).toHaveLength(1);
    expect(db.tables.tags[0].name).toBe("hot");
    const s1 = db.tables.flow_nodes.find((n) => n.node_key === "s1");
    expect((s1?.config as { tag_id: string }).tag_id).toBe(db.tables.tags[0].id);
  });
});
