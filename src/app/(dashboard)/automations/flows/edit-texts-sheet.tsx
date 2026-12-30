"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, RotateCcw, Send } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { editableFieldsForStep, applyEditedTextsToFlow } from "@/lib/packs/editable-fields";
import { resolveI18nText } from "@/lib/i18n/languages";
import type { IndustryPackManifest } from "@/lib/packs/types";
import type { PackFlow } from "@/lib/flows/pack-schema";
import { ChatSimulator } from "../packs/[key]/chat-simulator";

/**
 * D2's "edit texts per language (not the structure) with a live
 * preview": reads the pack's own stock step list (not flow_nodes) so
 * the form and the preview share one source of truth with D1 — only
 * one language is edited at a time, and saving replaces that field
 * for every language (the current edited_texts storage model has no
 * per-language key yet; flagged in STATUS.md).
 */

export function EditTextsSheet({
  businessFlowId,
  packKey,
  flowKey,
  editedTexts,
  open,
  onOpenChange,
  onSaved,
}: {
  businessFlowId: string;
  packKey: string;
  flowKey: string;
  editedTexts: Record<string, string>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const [flow, setFlow] = useState<PackFlow | null>(null);
  const [loading, setLoading] = useState(true);
  const [lang, setLang] = useState("en");
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const res = await fetch(`/api/packs/${packKey}`);
        if (!res.ok) throw new Error(`${res.status}`);
        const json = (await res.json()) as { pack: IndustryPackManifest };
        const found = json.pack.definition.flows.find((f) => f.key === flowKey) ?? null;
        if (!cancelled) {
          setFlow(found);
          setForm({ ...editedTexts });
        }
      } catch (err) {
        console.error(err);
        if (!cancelled) toast.error("Couldn't load this flow's text.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // editedTexts intentionally excluded — re-seeding the form every
    // keystroke upstream would wipe unsaved edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, packKey, flowKey]);

  const previewFlow = useMemo(() => (flow ? applyEditedTextsToFlow(flow, form) : null), [flow, form]);

  async function save() {
    setSaving(true);
    try {
      const res = await fetch(`/api/business-flows/${businessFlowId}/texts`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overrides: form }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `${res.status}`);
      toast.success("Text saved.");
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save.");
    } finally {
      setSaving(false);
    }
  }

  async function resetToDefault() {
    setResetting(true);
    try {
      const res = await fetch(`/api/business-flows/${businessFlowId}/reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `${res.status}`);
      setForm({});
      toast.success("Reset to the pack's default text.");
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't reset.");
    } finally {
      setResetting(false);
    }
  }

  async function testOnMyPhone() {
    setTesting(true);
    try {
      const res = await fetch(`/api/business-flows/${businessFlowId}/test`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `${res.status}`);
      toast.success(`Sent to ${json.sentTo}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't send the test message.");
    } finally {
      setTesting(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto bg-slate-900 text-slate-100 sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>Edit flow text</SheetTitle>
          <SheetDescription className="text-slate-400">
            Changes apply right away. One value replaces this text for every language.
          </SheetDescription>
        </SheetHeader>

        {loading || !flow || !previewFlow ? (
          <div className="flex h-40 items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-slate-500" />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 px-4 pb-4 lg:grid-cols-2">
            <div className="space-y-4">
              {flow.steps.flatMap((step) =>
                editableFieldsForStep(step).map((field) => {
                  const overrideKey = `${step.id}.${field.configKey}`;
                  const current = form[overrideKey] ?? resolveI18nText(field.value, "en");
                  return (
                    <div key={overrideKey} className="space-y-1">
                      <label className="text-xs font-medium text-slate-400">
                        {step.id} — {field.label}
                      </label>
                      <Textarea
                        value={current}
                        onChange={(e) => setForm((prev) => ({ ...prev, [overrideKey]: e.target.value }))}
                        className="bg-slate-950"
                        rows={2}
                      />
                    </div>
                  );
                }),
              )}
              {flow.steps.every((s) => editableFieldsForStep(s).length === 0) && (
                <p className="text-sm text-slate-500">This flow has no editable text.</p>
              )}
            </div>

            <div className="space-y-2">
              <Tabs value={lang} onValueChange={setLang}>
                <TabsList>
                  <TabsTrigger value="en">EN</TabsTrigger>
                  <TabsTrigger value="ta">TA</TabsTrigger>
                </TabsList>
              </Tabs>
              <ChatSimulator flow={previewFlow} lang={lang} offers={[]} />
            </div>
          </div>
        )}

        <SheetFooter className="flex-row justify-between gap-2">
          <Button variant="outline" onClick={testOnMyPhone} disabled={testing}>
            {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Test on my phone
          </Button>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={resetToDefault} disabled={resetting}>
              {resetting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
              Reset to pack default
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
