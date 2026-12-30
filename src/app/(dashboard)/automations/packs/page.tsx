"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Sparkles,
  Shirt,
  Building,
  ShoppingBasket,
  Utensils,
  Megaphone,
  Loader2,
  Workflow,
  FileText,
  ArrowRight,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";

/**
 * Part D1's "Automation → Industry pack" picker. Pack summaries come
 * from GET /api/packs (name/description already resolve to the
 * caller's language server-side is NOT done here — these are
 * I18nText maps, so this page shows English literally for the owner
 * chrome and lets the detail page handle per-field language choice).
 */

const PACK_ICONS: Record<string, typeof Sparkles> = {
  shirt: Shirt,
  building: Building,
  "shopping-basket": ShoppingBasket,
  utensils: Utensils,
  megaphone: Megaphone,
};

type I18nText = string | Record<string, string>;

function firstText(v: I18nText): string {
  return typeof v === "string" ? v : (v.en ?? Object.values(v)[0] ?? "");
}

interface PackSummary {
  key: string;
  name: I18nText;
  description: I18nText;
  icon: string;
  isLeadBusiness: boolean;
  flowCount: number;
  templateCount: number;
}

export default function IndustryPacksPage() {
  const router = useRouter();
  const [packs, setPacks] = useState<PackSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/packs");
        if (!res.ok) throw new Error(`${res.status}`);
        const json = (await res.json()) as { packs: PackSummary[] };
        if (!cancelled) setPacks(json.packs ?? []);
      } catch (err) {
        console.error(err);
        if (!cancelled) toast.error("Couldn't load industry packs.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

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
        <h1 className="text-2xl font-semibold text-white">Industry packs</h1>
        <p className="mt-1 text-sm text-slate-400">
          Ready-made flows, offers and WhatsApp templates for your kind of
          business. Preview before you apply — applying is safe to re-run and
          never overwrites text you&apos;ve already edited.
        </p>
      </header>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {packs.map((pack) => {
          const Icon = PACK_ICONS[pack.icon] ?? Sparkles;
          return (
            <button
              key={pack.key}
              type="button"
              onClick={() => router.push(`/automations/packs/${pack.key}`)}
              className="group flex flex-col gap-3 rounded-lg border border-slate-800 bg-slate-900 p-5 text-left transition-colors hover:border-primary/40 hover:bg-slate-800"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                  <Icon className="h-5 w-5 text-primary" />
                </div>
                <h3 className="text-sm font-semibold text-white">{firstText(pack.name)}</h3>
              </div>
              <p className="line-clamp-3 text-xs leading-relaxed text-slate-400">
                {firstText(pack.description)}
              </p>
              <div className="mt-auto flex items-center justify-between border-t border-slate-800 pt-3 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <Workflow className="h-3 w-3" />
                  {pack.flowCount} {pack.flowCount === 1 ? "flow" : "flows"}
                </span>
                <span className="inline-flex items-center gap-1">
                  <FileText className="h-3 w-3" />
                  {pack.templateCount} templates
                </span>
                {pack.isLeadBusiness && (
                  <Badge variant="outline" className="border-slate-700 bg-slate-800 text-slate-300">
                    Leads
                  </Badge>
                )}
                <ArrowRight className="ml-auto h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
