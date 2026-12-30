"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { PackTemplateSpec } from "@/lib/packs/types";

/**
 * Part D1's bulk Meta template submit: one row per template × language
 * (Meta templates are per-language), status from the last submit
 * attempt, and "fix and resubmit" for just the ones that failed.
 */

interface SubmitResult {
  templateKey: string;
  language: string;
  name: string;
  success: boolean;
  status?: string;
  error?: string;
}

const STATUS_COLORS: Record<string, string> = {
  pending: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  approved: "border-emerald-600/40 bg-emerald-500/10 text-emerald-300",
  rejected: "border-red-500/40 bg-red-500/10 text-red-300",
  "not submitted": "border-slate-700 bg-slate-800 text-slate-400",
};

function statusFor(r: SubmitResult | undefined): string {
  if (!r) return "not submitted";
  if (!r.success) return "rejected";
  return (r.status ?? "pending").toLowerCase();
}

export function TemplateSubmitPanel({ packKey, templates }: { packKey: string; templates: PackTemplateSpec[] }) {
  const [results, setResults] = useState<Record<string, SubmitResult>>({});
  const [submitting, setSubmitting] = useState(false);

  const rows = templates.flatMap((t) => Object.keys(t.body).map((lang) => ({ templateKey: t.key, language: lang })));

  async function submit(templateKeys?: string[]) {
    setSubmitting(true);
    try {
      const res = await fetch(`/api/packs/${packKey}/templates/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templateKeys }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `${res.status}`);
      const next: Record<string, SubmitResult> = { ...results };
      for (const r of (json.results ?? []) as SubmitResult[]) {
        next[`${r.templateKey}:${r.language}`] = r;
      }
      setResults(next);
      const failed = (json.results ?? []).filter((r: SubmitResult) => !r.success).length;
      if (failed > 0) toast.error(`${failed} template(s) were rejected — see the reason below.`);
      else toast.success("Templates submitted to Meta.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't submit templates.");
    } finally {
      setSubmitting(false);
    }
  }

  const failedKeys = Object.values(results)
    .filter((r) => !r.success)
    .map((r) => r.templateKey);

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 p-4">
        <div>
          <h3 className="text-sm font-semibold text-white">WhatsApp templates</h3>
          <p className="text-xs text-slate-400">Submitted to Meta for review before a flow can send them.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {failedKeys.length > 0 && (
            <Button size="sm" variant="outline" onClick={() => submit(failedKeys)} disabled={submitting}>
              <RefreshCw className="h-3.5 w-3.5" />
              Fix and resubmit ({failedKeys.length})
            </Button>
          )}
          <Button size="sm" onClick={() => submit(undefined)} disabled={submitting}>
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Submit all
          </Button>
        </div>
      </div>
      <div className="divide-y divide-slate-800">
        {rows.map(({ templateKey, language }) => {
          const r = results[`${templateKey}:${language}`];
          const status = statusFor(r);
          return (
            <div key={`${templateKey}:${language}`} className="flex items-center justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="truncate text-sm text-slate-200">
                  {templateKey} <span className="text-slate-500">({language})</span>
                </p>
                {r?.error && <p className="truncate text-xs text-red-400">{r.error}</p>}
              </div>
              <Badge variant="outline" className={STATUS_COLORS[status] ?? STATUS_COLORS["not submitted"]}>
                {status}
              </Badge>
            </div>
          );
        })}
      </div>
    </div>
  );
}
