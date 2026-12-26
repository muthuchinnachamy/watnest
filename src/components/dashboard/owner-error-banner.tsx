'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';

interface OwnerVisibleError {
  id: string;
  code: string;
  message: string;
  occurred_at: string;
}

/** EN+TA copy per actionable code (P0 Part E item 5) — the two codes
 *  wired so far (src/lib/errors/report.ts's callers). Payment-method
 *  and "WhatsApp disconnected" banners aren't here yet: this app has
 *  no payment-method concept, and no distinct disconnect signal from
 *  a send failure today — see the Part E report for that gap. */
const COPY: Record<string, { en: string; ta: string }> = {
  template_rejected: {
    en: 'One of your message templates was rejected by WhatsApp. Check Settings → Templates and resubmit it.',
    ta: 'உங்கள் செய்தி டெம்ப்ளேட் ஒன்று WhatsApp-ஆல் நிராகரிக்கப்பட்டது. அமைப்புகள் → டெம்ப்ளேட்களைச் சரிபார்த்து மீண்டும் சமர்ப்பிக்கவும்.',
  },
  broadcast_failed: {
    en: 'Your last broadcast failed to reach any recipients. Check your WhatsApp connection in Settings.',
    ta: 'உங்கள் கடைசி பிராட்காஸ்ட் யாருக்கும் சென்றடையவில்லை. அமைப்புகளில் உங்கள் WhatsApp இணைப்பைச் சரிபார்க்கவும்.',
  },
};

/**
 * Self-fetching owner-facing banner for actionable errors only
 * (P0 Part E item 5) — backed by GET /api/business/errors, which
 * already narrows app_errors down to the codes an owner can act on.
 * Renders nothing when there's no recent one, or for a code this
 * component doesn't have copy for yet.
 */
export function OwnerErrorBanner() {
  const [error, setError] = useState<OwnerVisibleError | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await fetch('/api/business/errors');
      if (cancelled || !res.ok) return;
      const body = await res.json();
      setError(body.error);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const copy = error ? COPY[error.code] : null;
  if (!copy) return null;

  return (
    <Card className="border-amber-500/30 bg-amber-500/5">
      <CardContent className="flex items-start gap-3 p-4">
        <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-400" />
        <div className="space-y-1 text-sm">
          <p className="text-amber-200">{copy.en}</p>
          <p className="text-amber-200/80">{copy.ta}</p>
        </div>
      </CardContent>
    </Card>
  );
}
