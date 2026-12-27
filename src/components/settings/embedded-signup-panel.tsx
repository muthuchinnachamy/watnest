'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Smartphone, CheckCircle2, XCircle, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';

interface SignupStep {
  step: string;
  ok: boolean;
  message: string;
}

interface WhatsAppAccountState {
  phone_number_id: string;
  display_phone: string | null;
  display_name: string | null;
  onboarding_type: string | null;
  link_status: string;
  disconnected_reason: string | null;
  connected_at: string | null;
  contacts_sync_status: string;
  history_sync_status: string;
}

// Meta's own account_update reference: PRIMARY_INACTIVITY fires at
// ~14 days of no activity on a Coexistence number. The banner shows
// 2 days early as a buffer — see COEXISTENCE_EMBEDDED_SIGNUP.md's
// "Corrections" section.
const REMINDER_AFTER_DAYS = 12;
const META_INACTIVITY_DAYS = 14;

declare global {
  interface Window {
    FB?: {
      init: (opts: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }) => void;
      login: (
        callback: (response: { authResponse?: { code?: string } }) => void,
        opts: { config_id: string; response_type: 'code'; override_default_response_type: true; extras: Record<string, unknown> },
      ) => void;
    };
    fbAsyncInit?: () => void;
  }
}

let sdkLoadStarted = false;

function loadFacebookSdk(appId: string, graphVersion: string): void {
  if (sdkLoadStarted || typeof window === 'undefined') return;
  sdkLoadStarted = true;
  window.fbAsyncInit = function fbAsyncInit() {
    // xfbml:true matches Meta's own implementation example (the
    // original draft here had `false` — see the spec's corrections).
    window.FB?.init({ appId, autoLogAppEvents: true, xfbml: true, version: graphVersion });
  };
  const script = document.createElement('script');
  script.src = 'https://connect.facebook.net/en_US/sdk.js';
  script.async = true;
  script.defer = true;
  document.body.appendChild(script);
}

function daysSince(iso: string | null): number | null {
  if (!iso) return null;
  return Math.floor((Date.now() - new Date(iso).getTime()) / (1000 * 60 * 60 * 24));
}

/**
 * STATUS.md open item 3 — in-app Embedded Signup v4 + Coexistence.
 * Only rendered when NEXT_PUBLIC_ES_ENABLED is set — the actual
 * server-side gate is ES_ENABLED on the POST route; this flag just
 * controls whether the UI (and the FB SDK) loads at all.
 *
 * Deliberately a separate panel from ConnectNumberPanel (the
 * admin-run manual flow, STATUS.md open item 2) rather than merged
 * into it — this one runs entirely in the owner's own browser via
 * FB.login(), never touches WHATSAPP_SYSTEM_TOKEN client-side, and
 * has a materially different step sequence (no WABA/phone id text
 * fields — Meta's popup returns them).
 */
export function EmbeddedSignupPanel({ businessId }: { businessId: string }) {
  const [account, setAccount] = useState<WhatsAppAccountState | null>(null);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [steps, setSteps] = useState<SignupStep[]>([]);
  const [twoFaAck, setTwoFaAck] = useState(false);
  const pendingCode = useRef<string | null>(null);

  const appId = process.env.NEXT_PUBLIC_META_APP_ID;
  const configId = process.env.NEXT_PUBLIC_META_ES_CONFIG_ID;
  const graphVersion = process.env.NEXT_PUBLIC_META_GRAPH_VERSION || 'v21.0';

  const fetchAccount = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/business/whatsapp-accounts?businessId=${businessId}`);
      if (res.ok) {
        const data = await res.json();
        setAccount(data.account ?? null);
      }
    } finally {
      setLoading(false);
    }
  }, [businessId]);

  useEffect(() => {
    fetchAccount();
  }, [fetchAccount]);

  useEffect(() => {
    if (appId) loadFacebookSdk(appId, graphVersion);
  }, [appId, graphVersion]);

  const finishSignup = useCallback(
    async (connectionType: 'coexistence' | 'api_only', wabaId: string, phoneNumberId: string) => {
      const code = pendingCode.current;
      if (!code) return;
      setConnecting(true);
      setSteps([]);
      try {
        const res = await fetch('/api/whatsapp/embedded-signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ businessId, code, wabaId, phoneNumberId, connectionType }),
        });
        const data = await res.json();
        setSteps(data.steps ?? []);
        if (res.ok && data.success) {
          toast.success('WhatsApp connected.');
          await fetchAccount();
        } else {
          toast.error(data.steps?.at(-1)?.message ?? data.error ?? 'Connect failed.');
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Connect failed.');
      } finally {
        setConnecting(false);
        pendingCode.current = null;
      }
    },
    [businessId, fetchAccount],
  );

  // Meta's postMessage events from the Embedded Signup popup — origin
  // check matches Meta's own example (any origin ending in
  // facebook.com), payload shapes confirmed against Meta's own docs
  // (see COEXISTENCE_EMBEDDED_SIGNUP.md's corrections).
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (!event.origin.endsWith('facebook.com')) return
      let payload: { type?: string; event?: string; data?: Record<string, unknown> }
      try {
        payload = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (payload.type !== 'WA_EMBEDDED_SIGNUP') return;

      const data = payload.data ?? {};
      if (payload.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING') {
        void finishSignup('coexistence', String(data.waba_id ?? ''), String(data.phone_number_id ?? ''));
      } else if (payload.event === 'FINISH') {
        void finishSignup('api_only', String(data.waba_id ?? ''), String(data.phone_number_id ?? ''));
      } else if (payload.event === 'CANCEL') {
        toast.info(`Signup cancelled at step: ${String(data.current_step ?? 'unknown')}`);
        pendingCode.current = null;
      } else if (payload.event === 'ERROR') {
        toast.error(String(data.error_message ?? 'Embedded Signup failed'));
        pendingCode.current = null;
      }
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [finishSignup]);

  function handleConnectClick() {
    if (!twoFaAck) {
      toast.error('Please confirm the pre-check above before continuing.');
      return;
    }
    if (!window.FB || !configId) {
      toast.error('Embedded Signup is not fully configured on this server yet.');
      return;
    }
    window.FB.login(
      (response) => {
        const code = response.authResponse?.code;
        if (!code) {
          toast.error('Facebook did not return a signup code.');
          return;
        }
        // The code itself has a 5-minute TTL (Meta's own docs) — held
        // only until the matching postMessage event arrives, normally
        // within the same popup-close tick.
        pendingCode.current = code;
      },
      {
        config_id: configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' },
      },
    );
  }

  const connectedDays = daysSince(account?.connected_at ?? null);
  const showReminder =
    account?.onboarding_type === 'coexistence' &&
    account.link_status === 'linked' &&
    connectedDays !== null &&
    connectedDays >= REMINDER_AFTER_DAYS;

  return (
    <Card className="bg-slate-900 border-slate-700 ring-0 ring-transparent">
      <CardHeader>
        <CardTitle className="text-white flex items-center gap-2">
          <Smartphone className="size-4" />
          Connect WhatsApp (self-service)
        </CardTitle>
        <CardDescription className="text-slate-400">
          Keep using the WhatsApp Business app on your phone alongside Watnest (Coexistence), or
          connect a fresh number for API-only use — both start here, in your own browser.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="size-5 animate-spin text-slate-400" />
          </div>
        ) : account ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-slate-700 bg-slate-800/50 p-3">
              <span className="text-sm text-white">{account.display_name ?? account.display_phone ?? account.phone_number_id}</span>
              <Badge className="text-xs border bg-slate-700/40 text-slate-300 border-slate-600">
                {account.onboarding_type ?? 'manual'}
              </Badge>
              <Badge
                className={`text-xs border ${
                  account.link_status === 'linked'
                    ? 'bg-primary/20 text-primary border-primary/30'
                    : 'bg-red-600/20 text-red-400 border-red-600/30'
                }`}
              >
                {account.link_status}
              </Badge>
              {account.onboarding_type === 'coexistence' && (
                <>
                  <Badge className="text-xs border bg-slate-700/40 text-slate-300 border-slate-600">
                    contacts: {account.contacts_sync_status}
                  </Badge>
                  <Badge className="text-xs border bg-slate-700/40 text-slate-300 border-slate-600">
                    history: {account.history_sync_status}
                  </Badge>
                </>
              )}
            </div>
            {account.link_status === 'disconnected' && (
              <div className="flex items-start gap-2 rounded-md border border-red-600/30 bg-red-600/10 p-3 text-sm text-red-300">
                <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                <span>
                  This number disconnected{account.disconnected_reason ? ` (${account.disconnected_reason})` : ''}.
                  Reconnect it below.
                </span>
              </div>
            )}
            {showReminder && (
              <div className="flex items-start gap-2 rounded-md border border-yellow-600/30 bg-yellow-600/10 p-3 text-sm text-yellow-300">
                <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                <span>
                  Open the WhatsApp Business app on your phone about every {META_INACTIVITY_DAYS} days (Meta&apos;s
                  limit) to keep this Coexistence connection active.
                </span>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="space-y-2 rounded-md border border-slate-700 bg-slate-800/40 p-3 text-sm text-slate-300">
              <p className="font-medium text-white">Before you start</p>
              <ul className="list-disc pl-5 space-y-1">
                <li>Number active on the WhatsApp Business app (latest version).</li>
                <li>Recommended: turn off the Two-step verification PIN to avoid signup issues.</li>
              </ul>
              <label className="flex items-center gap-2 pt-1 text-slate-200">
                <input type="checkbox" checked={twoFaAck} onChange={(e) => setTwoFaAck(e.target.checked)} />
                I&apos;ve checked the above.
              </label>
            </div>
            <Button
              onClick={handleConnectClick}
              disabled={connecting || !appId || !configId}
              className="bg-primary hover:bg-primary/90 text-primary-foreground"
            >
              {connecting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Connecting…
                </>
              ) : (
                'Connect WhatsApp'
              )}
            </Button>
            {(!appId || !configId) && (
              <p className="text-xs text-slate-500">Embedded Signup is not yet configured on this server.</p>
            )}
          </>
        )}

        {steps.length > 0 && (
          <ul className="space-y-1.5 rounded-md border border-slate-700 bg-slate-800/40 p-3">
            {steps.map((s, i) => (
              <li key={`${s.step}-${i}`} className="flex items-start gap-2 text-sm">
                {s.ok ? (
                  <CheckCircle2 className="size-4 text-primary shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="size-4 text-red-400 shrink-0 mt-0.5" />
                )}
                <span className={s.ok ? 'text-slate-300' : 'text-red-300'}>
                  <span className="font-medium capitalize">{s.step}:</span> {s.message}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
