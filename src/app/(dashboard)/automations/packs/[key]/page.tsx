"use client";

import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { IndustryPackManifest } from "@/lib/packs/types";
import { ChatSimulator } from "./chat-simulator";
import { TemplateSubmitPanel } from "./template-submit-panel";

type I18nText = string | Record<string, string>;
function firstText(v: I18nText): string {
  return typeof v === "string" ? v : (v.en ?? Object.values(v)[0] ?? "");
}

export default function PackDetailPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = use(params);
  const router = useRouter();
  const [pack, setPack] = useState<IndustryPackManifest | null>(null);
  const [loading, setLoading] = useState(true);
  const [lang, setLang] = useState("en");
  const [flowIndex, setFlowIndex] = useState(0);
  const [applying, setApplying] = useState(false);
  const [applyResult, setApplyResult] = useState<{ ok: boolean; flows: Array<{ flowKey: string; ok: boolean }> } | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/packs/${key}`);
        if (!res.ok) throw new Error(`${res.status}`);
        const json = (await res.json()) as { pack: IndustryPackManifest };
        if (!cancelled) setPack(json.pack);
      } catch (err) {
        console.error(err);
        if (!cancelled) toast.error("Couldn't load this pack.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [key]);

  async function handleApply() {
    setApplying(true);
    setApplyResult(null);
    try {
      const res = await fetch(`/api/packs/${key}/apply`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok && res.status !== 207) throw new Error(json.error ?? `${res.status}`);
      setApplyResult(json);
      if (json.ok) toast.success("Pack applied — flows are live.");
      else toast.error("Applied with issues — see below.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't apply this pack.");
    } finally {
      setApplying(false);
    }
  }

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
      </div>
    );
  }
  if (!pack) {
    return <div className="p-6 text-sm text-slate-400">Pack not found.</div>;
  }

  const flow = pack.definition.flows[flowIndex];
  const languages = Array.from(new Set(pack.definition.flows.flatMap((f) => (typeof f.name === "string" ? ["en"] : Object.keys(f.name)))));

  return (
    <div className="space-y-6 p-6">
      <header className="flex items-start justify-between gap-3">
        <div>
          <Button variant="ghost" size="sm" onClick={() => router.push("/automations/packs")} className="-ml-2 mb-1">
            <ArrowLeft className="h-3.5 w-3.5" />
            Industry packs
          </Button>
          <h1 className="text-2xl font-semibold text-white">{firstText(pack.name)}</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-400">{firstText(pack.description)}</p>
        </div>
        <Button onClick={handleApply} disabled={applying}>
          {applying && <Loader2 className="h-4 w-4 animate-spin" />}
          Apply pack
        </Button>
      </header>

      {applyResult && (
        <div
          className={`flex items-center gap-2 rounded-lg border p-3 text-sm ${
            applyResult.ok
              ? "border-emerald-600/40 bg-emerald-500/10 text-emerald-300"
              : "border-amber-500/40 bg-amber-500/10 text-amber-300"
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>
            {applyResult.flows.filter((f) => f.ok).length}/{applyResult.flows.length} flows applied.
            {!applyResult.ok && " Some flows had validation issues — check the console for details."}
          </span>
        </div>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs value={String(flowIndex)} onValueChange={(v) => setFlowIndex(Number(v))}>
            <TabsList>
              {pack.definition.flows.map((f, i) => (
                <TabsTrigger key={f.key} value={String(i)}>
                  {firstText(f.name)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {languages.length > 1 && (
            <Tabs value={lang} onValueChange={setLang}>
              <TabsList>
                {languages.map((code) => (
                  <TabsTrigger key={code} value={code}>
                    {code.toUpperCase()}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )}
        </div>
        <ChatSimulator flow={flow} lang={lang} offers={pack.defaultOffers} />
      </section>

      <TemplateSubmitPanel packKey={pack.key} templates={pack.templates} />
    </div>
  );
}
