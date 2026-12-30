"use client";

import { useMemo, useState } from "react";
import { RotateCcw, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { startSimulation, resumeSimulation, type SimBubble, type SimState } from "@/lib/packs/preview-simulator";
import type { PackFlow } from "@/lib/flows/pack-schema";
import type { PackOfferSpec } from "@/lib/packs/types";

/**
 * Part D1's "chat simulator that runs any flow with clickable buttons
 * and typed inputs (no WhatsApp send)". Entirely client-side — the
 * pack's own step list (preview-simulator.ts) never touches the
 * network or Supabase, so switching flows/language or restarting is
 * instant.
 */

export function ChatSimulator({
  flow,
  lang,
  offers,
}: {
  flow: PackFlow;
  lang: string;
  offers: readonly PackOfferSpec[];
}) {
  const [bubbles, setBubbles] = useState<SimBubble[]>(() => startSimulation(flow, lang, offers).bubbles);
  const [state, setState] = useState<SimState>(() => startSimulation(flow, lang, offers).state);
  const [typed, setTyped] = useState("");

  const restart = () => {
    const r = startSimulation(flow, lang, offers);
    setBubbles(r.bubbles);
    setState(r.state);
    setTyped("");
  };

  // Flow or language changed out from under us — restart fresh.
  const key = `${flow.key}:${lang}`;
  const [lastKey, setLastKey] = useState(key);
  if (key !== lastKey) {
    setLastKey(key);
    restart();
  }

  function advance(value: string) {
    const r = resumeSimulation(flow, state, { value }, lang, offers);
    setBubbles((prev) => [...prev, ...r.bubbles]);
    setState(r.state);
    setTyped("");
  }

  const lastBubble = bubbles[bubbles.length - 1];
  const awaitingChoice = lastBubble?.kind === "buttons" || lastBubble?.kind === "list";
  const awaitingChoicesInCollect = lastBubble?.kind === "text" && Array.isArray(lastBubble.choices);
  const awaitingFreeText = Boolean(state.awaitingField) && !awaitingChoicesInCollect;

  return (
    <div className="flex h-[480px] flex-col rounded-lg border border-slate-800 bg-slate-950">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2">
        <span className="text-xs font-medium text-slate-400">Preview — nothing here is sent on WhatsApp</span>
        <Button variant="ghost" size="sm" onClick={restart}>
          <RotateCcw className="h-3.5 w-3.5" />
          Restart
        </Button>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto p-4">
        {bubbles.map((b, i) => (
          <Bubble key={i} bubble={b} onPick={advance} />
        ))}
        {state.done && (
          <p className="pt-2 text-center text-[11px] text-slate-500">— end of this path —</p>
        )}
      </div>

      {awaitingFreeText && (
        <form
          className="flex items-center gap-2 border-t border-slate-800 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim()) advance(typed.trim());
          }}
        >
          <Input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="Type a reply…"
            className="bg-slate-900"
            autoFocus
          />
          <Button type="submit" size="sm" disabled={!typed.trim()}>
            <Send className="h-3.5 w-3.5" />
          </Button>
        </form>
      )}
      {!awaitingFreeText && !awaitingChoice && !state.done && bubbles.length > 0 && (
        <p className="border-t border-slate-800 p-3 text-center text-[11px] text-slate-500">Loading…</p>
      )}
    </div>
  );
}

function Bubble({ bubble, onPick }: { bubble: SimBubble; onPick: (value: string) => void }) {
  const align = bubble.from === "bot" ? "justify-start" : "justify-center";
  const bodyClass = useMemo(() => {
    if (bubble.from === "owner") return "bg-amber-500/10 text-amber-200 border border-amber-500/30";
    if (bubble.from === "system") return "bg-slate-800/60 text-slate-400 text-[11px] italic";
    return "bg-slate-800 text-slate-100";
  }, [bubble.from]);

  return (
    <div className={`flex ${align}`}>
      <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${bodyClass}`}>
        {bubble.from === "owner" && <p className="mb-0.5 text-[10px] uppercase tracking-wide text-amber-400">Owner notified</p>}
        {bubble.kind === "media" && (
          <p className="text-xs text-slate-400">[{bubble.mediaType}]{bubble.text ? ` ${bubble.text}` : ""}</p>
        )}
        {bubble.kind !== "media" && bubble.text && <p>{bubble.text}</p>}

        {bubble.kind === "buttons" && bubble.buttons && (
          <div className="mt-2 flex flex-wrap gap-2">
            {bubble.buttons.map((btn) => (
              <Button key={btn.id} size="sm" variant="outline" onClick={() => onPick(btn.id)}>
                {btn.title}
              </Button>
            ))}
          </div>
        )}

        {bubble.kind === "list" && bubble.listRows && (
          <div className="mt-2 space-y-1.5">
            {bubble.listRows.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => onPick(row.id)}
                className="block w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-left text-xs hover:border-primary/40"
              >
                <span className="font-medium text-white">{row.title}</span>
                {row.description && <span className="block text-slate-400">{row.description}</span>}
              </button>
            ))}
          </div>
        )}

        {bubble.kind === "text" && Array.isArray(bubble.choices) && (
          <div className="mt-2 flex flex-wrap gap-2">
            {bubble.choices.map((c) => (
              <Button key={c} size="sm" variant="outline" onClick={() => onPick(c)}>
                {c}
              </Button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
