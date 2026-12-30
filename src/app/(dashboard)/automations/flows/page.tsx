"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, Pencil, Workflow } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EditTextsSheet } from "./edit-texts-sheet";

/**
 * Part D1's picker applies a pack; this page (D2) is where the owner
 * manages the flows it created — on/off, per-text edits, reset,
 * test-on-my-phone. Scoped to business_flows (pack-sourced flows),
 * distinct from the hand-built Flows-BETA builder at /flows.
 */

interface BusinessFlowRow {
  id: string;
  packKey: string;
  flowKey: string;
  flowId: string | null;
  active: boolean;
  editedTexts: Record<string, string>;
  editedTextCount: number;
  name: string;
  status: string | null;
  executionCount: number;
}

export default function AutomationFlowsPage() {
  const [rows, setRows] = useState<BusinessFlowRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<BusinessFlowRow | null>(null);

  async function load() {
    try {
      const res = await fetch("/api/business-flows");
      if (!res.ok) throw new Error(`${res.status}`);
      const json = (await res.json()) as { flows: BusinessFlowRow[] };
      setRows(json.flows ?? []);
    } catch (err) {
      console.error(err);
      toast.error("Couldn't load your flows.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function toggle(row: BusinessFlowRow, active: boolean) {
    setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, active } : r)));
    try {
      const res = await fetch(`/api/business-flows/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active }),
      });
      if (!res.ok) throw new Error(`${res.status}`);
      toast.success(active ? "Flow turned on." : "Flow turned off.");
    } catch (err) {
      setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, active: !active } : r)));
      console.error(err);
      toast.error("Couldn't change that — try again.");
    }
  }

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold text-white">Flows</h1>
        <p className="mt-1 text-sm text-slate-400">
          The flows your applied industry packs created. Turn any off, edit its wording, or send yourself a test.
        </p>
      </header>

      {rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-700 bg-slate-900/50 px-6 py-16 text-center">
          <Workflow className="h-8 w-8 text-slate-600" />
          <h2 className="mt-4 text-base font-medium text-white">No pack flows yet</h2>
          <p className="mt-1 max-w-md text-sm text-slate-400">
            Apply an industry pack from Automation → Industry packs to get started.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-900">
          {rows.map((row) => (
            <div key={row.id} className="flex items-center justify-between gap-4 p-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="truncate text-sm font-medium text-white">{row.name}</p>
                  <Badge variant="outline" className="border-slate-700 bg-slate-800 text-[10px] text-slate-400">
                    {row.packKey}
                  </Badge>
                  {row.editedTextCount > 0 && (
                    <Badge variant="outline" className="border-primary/40 bg-primary/10 text-[10px] text-primary">
                      {row.editedTextCount} edited
                    </Badge>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  {row.executionCount} {row.executionCount === 1 ? "run" : "runs"}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setEditing(row)}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit text
                </Button>
                <Switch
                  checked={row.active}
                  onCheckedChange={(checked) => toggle(row, checked)}
                  aria-label={`${row.active ? "Turn off" : "Turn on"} ${row.name}`}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <EditTextsSheet
          businessFlowId={editing.id}
          packKey={editing.packKey}
          flowKey={editing.flowKey}
          editedTexts={editing.editedTexts}
          open={Boolean(editing)}
          onOpenChange={(open) => !open && setEditing(null)}
          onSaved={() => load()}
        />
      )}
    </div>
  );
}
