'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Smartphone, Users, Megaphone, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

const STEPS = [
  {
    icon: Smartphone,
    en: { title: 'Connect WhatsApp', body: 'Link your WhatsApp Business number so messages start flowing.' },
    ta: { title: 'WhatsApp இணைக்கவும்', body: 'செய்திகள் வர உங்கள் WhatsApp Business எண்ணை இணைக்கவும்.' },
    href: '/settings?tab=connect-number',
  },
  {
    icon: Users,
    en: { title: 'Import contacts', body: 'Add your customer list so you can reach them.' },
    ta: { title: 'தொடர்புகளை இறக்குமதி செய்யவும்', body: 'உங்கள் வாடிக்கையாளர் பட்டியலைச் சேர்க்கவும்.' },
    href: '/contacts',
  },
  {
    icon: Megaphone,
    en: { title: 'Send your first broadcast', body: 'Share an offer with everyone who has opted in.' },
    ta: { title: 'உங்கள் முதல் பிராட்காஸ்ட் அனுப்பவும்', body: 'ஒப்புதல் அளித்த அனைவருக்கும் ஒரு சலுகையைப் பகிரவும்.' },
    href: '/broadcasts/new',
  },
] as const;

/**
 * First-login welcome screen (P0 admin/client management Part H item
 * 3) — a 3-step guide shown once, before the onboarding checklist
 * (OnboardingChecklistCard) does the ongoing-progress job. Self-
 * fetches /api/business/welcome-status so it drops into the
 * dashboard with no state threaded from the page.
 */
export function WelcomeScreen() {
  const [seen, setSeen] = useState<boolean | null>(null);

  useEffect(() => {
    (async () => {
      const res = await fetch('/api/business/welcome-status');
      if (!res.ok) return;
      const body = await res.json();
      setSeen(body.seen);
    })();
  }, []);

  async function dismiss() {
    setSeen(true);
    fetch('/api/business/welcome-status', { method: 'POST' }).catch(() => {});
  }

  if (seen !== false) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="relative w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900 p-6">
        <button onClick={dismiss} className="absolute right-4 top-4 text-slate-500 hover:text-slate-300" aria-label="Close">
          <X className="size-5" />
        </button>
        <h2 className="text-xl font-bold text-white">Welcome to Watnest! / Watnest-க்கு வரவேற்கிறோம்!</h2>
        <p className="mt-1 text-sm text-slate-400">Three steps to get your WhatsApp CRM live.</p>
        <div className="mt-5 space-y-4">
          {STEPS.map((step, i) => (
            <Link
              key={step.href}
              href={step.href}
              onClick={dismiss}
              className="flex items-start gap-3 rounded-lg border border-slate-800 bg-slate-950 p-3 hover:bg-slate-800"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/20 text-sm font-semibold text-primary">
                {i + 1}
              </span>
              <step.icon className="mt-0.5 size-4 shrink-0 text-slate-400" />
              <div>
                <p className="text-sm font-medium text-white">
                  {step.en.title} <span className="text-slate-500">/ {step.ta.title}</span>
                </p>
                <p className="text-xs text-slate-400">{step.en.body}</p>
                <p className="text-xs text-slate-500">{step.ta.body}</p>
              </div>
            </Link>
          ))}
        </div>
        <Button className="mt-5 w-full" onClick={dismiss}>
          Got it / புரிந்தது
        </Button>
      </div>
    </div>
  );
}
