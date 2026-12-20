'use client';

import { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { useBusinessRole } from '@/hooks/use-business-role';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import { Loader2, Save } from 'lucide-react';
import { DEFAULT_CONSENT_KEYWORDS } from '@/lib/contacts/consent-keywords';
import { DEFAULT_CONSENT_REPLIES, DEFAULT_QR_REPLIES } from '@/lib/contacts/consent-settings';

function toLines(values: string[] | null | undefined): string {
  return (values ?? []).join('\n');
}

function fromLines(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function ConsentSettingsPanel() {
  const supabase = createClient();
  const { user, loading: authLoading } = useAuth();
  const { businessId, loading: businessRoleLoading } = useBusinessRole();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [optOutKeywords, setOptOutKeywords] = useState('');
  const [optInKeywords, setOptInKeywords] = useState('');
  const [optOutReplyEn, setOptOutReplyEn] = useState('');
  const [optOutReplyTa, setOptOutReplyTa] = useState('');
  const [optInReplyEn, setOptInReplyEn] = useState('');
  const [optInReplyTa, setOptInReplyTa] = useState('');
  const [qrWelcomeEn, setQrWelcomeEn] = useState('');
  const [qrWelcomeTa, setQrWelcomeTa] = useState('');
  const [qrAlreadySubscribedEn, setQrAlreadySubscribedEn] = useState('');
  const [qrAlreadySubscribedTa, setQrAlreadySubscribedTa] = useState('');
  const [frequencyCap, setFrequencyCap] = useState('2');
  const [marketingRate, setMarketingRate] = useState('0.86');
  const [sendRate, setSendRate] = useState('10');

  const fetchSettings = useCallback(
    async (businessId: string) => {
      setLoading(true);
      const { data } = await supabase
        .from('consent_settings')
        .select('*')
        .eq('business_id', businessId)
        .maybeSingle();

      setOptOutKeywords(toLines(data?.opt_out_keywords));
      setOptInKeywords(toLines(data?.opt_in_keywords));
      setOptOutReplyEn(data?.opt_out_reply_en ?? '');
      setOptOutReplyTa(data?.opt_out_reply_ta ?? '');
      setOptInReplyEn(data?.opt_in_reply_en ?? '');
      setOptInReplyTa(data?.opt_in_reply_ta ?? '');
      setQrWelcomeEn(data?.qr_welcome_en ?? '');
      setQrWelcomeTa(data?.qr_welcome_ta ?? '');
      setQrAlreadySubscribedEn(data?.qr_already_subscribed_en ?? '');
      setQrAlreadySubscribedTa(data?.qr_already_subscribed_ta ?? '');
      setFrequencyCap(String(data?.broadcast_frequency_cap ?? 2));
      setMarketingRate(String(data?.marketing_rate ?? 0.86));
      setSendRate(String(data?.send_rate_per_second ?? 10));
      setLoading(false);
    },
    [supabase]
  );

  useEffect(() => {
    if (authLoading || businessRoleLoading) return;
    if (!user || !businessId) {
      // Terminal "no session"/"no business yet" branch, not a cascading
      // re-render — there's nothing to fetch settings for, so this is
      // the only state update this effect will ever make on this path.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLoading(false);
      return;
    }
    fetchSettings(businessId);
  }, [authLoading, businessRoleLoading, user, businessId, fetchSettings]);

  async function handleSave() {
    if (!user || !businessId) return;

    const parsedCap = Number.parseInt(frequencyCap, 10);
    if (!Number.isFinite(parsedCap) || parsedCap < 0) {
      toast.error('Frequency cap must be a whole number ≥ 0');
      return;
    }
    const parsedRate = Number.parseFloat(marketingRate);
    if (!Number.isFinite(parsedRate) || parsedRate < 0) {
      toast.error('Marketing rate must be a number ≥ 0');
      return;
    }
    const parsedSendRate = Number.parseInt(sendRate, 10);
    if (!Number.isFinite(parsedSendRate) || parsedSendRate < 1 || parsedSendRate > 20) {
      toast.error('Send rate must be a whole number between 1 and 20');
      return;
    }

    setSaving(true);

    const { error } = await supabase.from('consent_settings').upsert(
      {
        user_id: user.id,
        business_id: businessId,
        opt_out_keywords: fromLines(optOutKeywords),
        opt_in_keywords: fromLines(optInKeywords),
        opt_out_reply_en: optOutReplyEn.trim() || null,
        opt_out_reply_ta: optOutReplyTa.trim() || null,
        opt_in_reply_en: optInReplyEn.trim() || null,
        opt_in_reply_ta: optInReplyTa.trim() || null,
        qr_welcome_en: qrWelcomeEn.trim() || null,
        qr_welcome_ta: qrWelcomeTa.trim() || null,
        qr_already_subscribed_en: qrAlreadySubscribedEn.trim() || null,
        qr_already_subscribed_ta: qrAlreadySubscribedTa.trim() || null,
        broadcast_frequency_cap: parsedCap,
        marketing_rate: parsedRate,
        send_rate_per_second: parsedSendRate,
      },
      { onConflict: 'business_id' }
    );

    if (error) {
      toast.error('Failed to save consent settings');
    } else {
      toast.success('Consent settings saved');
    }
    setSaving(false);
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="size-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Card className="bg-slate-900 border-slate-700 ring-0 ring-transparent">
        <CardHeader>
          <CardTitle className="text-white">Opt-out keywords</CardTitle>
          <CardDescription className="text-slate-400">
            One per line. Matched against the whole message, not a substring —
            &quot;STOP&quot; matches, &quot;don&apos;t stop sending&quot; doesn&apos;t. Leave
            blank to use the built-in defaults shown below.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Textarea
            value={optOutKeywords}
            onChange={(e) => setOptOutKeywords(e.target.value)}
            placeholder={DEFAULT_CONSENT_KEYWORDS.optOut.join('\n')}
            className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500 min-h-[140px] font-mono text-sm"
          />
        </CardContent>
      </Card>

      <Card className="bg-slate-900 border-slate-700 ring-0 ring-transparent">
        <CardHeader>
          <CardTitle className="text-white">Opt-in keywords</CardTitle>
          <CardDescription className="text-slate-400">
            One per line. Leave blank to use the built-in defaults shown below.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Textarea
            value={optInKeywords}
            onChange={(e) => setOptInKeywords(e.target.value)}
            placeholder={DEFAULT_CONSENT_KEYWORDS.optIn.join('\n')}
            className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500 min-h-[110px] font-mono text-sm"
          />
        </CardContent>
      </Card>

      <Card className="bg-slate-900 border-slate-700 ring-0 ring-transparent">
        <CardHeader>
          <CardTitle className="text-white">Reply messages</CardTitle>
          <CardDescription className="text-slate-400">
            Sent automatically the instant a customer opts out or back in. Use{' '}
            <code className="text-slate-300">{'{shop}'}</code> for your business name
            (Settings → WhatsApp Config). Leave blank to use the defaults shown below.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-slate-300">Opt-out reply — English</Label>
            <Textarea
              value={optOutReplyEn}
              onChange={(e) => setOptOutReplyEn(e.target.value)}
              placeholder={DEFAULT_CONSENT_REPLIES.optOutReplyEn}
              className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500 min-h-[60px] text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-slate-300">Opt-out reply — Tamil</Label>
            <Textarea
              value={optOutReplyTa}
              onChange={(e) => setOptOutReplyTa(e.target.value)}
              placeholder={DEFAULT_CONSENT_REPLIES.optOutReplyTa}
              className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500 min-h-[60px] text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-slate-300">Opt-in reply — English</Label>
            <Textarea
              value={optInReplyEn}
              onChange={(e) => setOptInReplyEn(e.target.value)}
              placeholder={DEFAULT_CONSENT_REPLIES.optInReplyEn}
              className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500 min-h-[60px] text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-slate-300">Opt-in reply — Tamil</Label>
            <Textarea
              value={optInReplyTa}
              onChange={(e) => setOptInReplyTa(e.target.value)}
              placeholder={DEFAULT_CONSENT_REPLIES.optInReplyTa}
              className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500 min-h-[60px] text-sm"
            />
          </div>
        </CardContent>
      </Card>

      <Card className="bg-slate-900 border-slate-700 ring-0 ring-transparent">
        <CardHeader>
          <CardTitle className="text-white">QR opt-in replies</CardTitle>
          <CardDescription className="text-slate-400">
            Sent when a customer scans the opt-in QR standee (Settings → Opt-in QR). Use{' '}
            <code className="text-slate-300">{'{shop}'}</code> and{' '}
            <code className="text-slate-300">{'{code}'}</code> in the welcome reply. Leave
            blank to use the defaults shown below.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-slate-300">Welcome reply — English</Label>
            <Textarea
              value={qrWelcomeEn}
              onChange={(e) => setQrWelcomeEn(e.target.value)}
              placeholder={DEFAULT_QR_REPLIES.qrWelcomeEn}
              className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500 min-h-[60px] text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-slate-300">Welcome reply — Tamil</Label>
            <Textarea
              value={qrWelcomeTa}
              onChange={(e) => setQrWelcomeTa(e.target.value)}
              placeholder={DEFAULT_QR_REPLIES.qrWelcomeTa}
              className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500 min-h-[60px] text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-slate-300">Already-subscribed reply — English</Label>
            <Textarea
              value={qrAlreadySubscribedEn}
              onChange={(e) => setQrAlreadySubscribedEn(e.target.value)}
              placeholder={DEFAULT_QR_REPLIES.qrAlreadySubscribedEn}
              className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500 min-h-[60px] text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-slate-300">Already-subscribed reply — Tamil</Label>
            <Textarea
              value={qrAlreadySubscribedTa}
              onChange={(e) => setQrAlreadySubscribedTa(e.target.value)}
              placeholder={DEFAULT_QR_REPLIES.qrAlreadySubscribedTa}
              className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500 min-h-[60px] text-sm"
            />
          </div>
        </CardContent>
      </Card>

      <Card className="bg-slate-900 border-slate-700 ring-0 ring-transparent">
        <CardHeader>
          <CardTitle className="text-white">Broadcast consent guard</CardTitle>
          <CardDescription className="text-slate-400">
            Backend-enforced limits for marketing broadcasts — a contact is excluded if
            pending/opted-out, or if they&apos;ve hit the frequency cap below.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label className="text-slate-300">Frequency cap (per 7 days)</Label>
            <Input
              type="number"
              min={0}
              step={1}
              value={frequencyCap}
              onChange={(e) => setFrequencyCap(e.target.value)}
              className="bg-slate-800 border-slate-700 text-white"
            />
            <p className="text-xs text-slate-500">
              Max marketing broadcasts a contact can receive in a rolling 7 days.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label className="text-slate-300">Marketing rate (₹ per message)</Label>
            <Input
              type="number"
              min={0}
              step={0.01}
              value={marketingRate}
              onChange={(e) => setMarketingRate(e.target.value)}
              className="bg-slate-800 border-slate-700 text-white"
            />
            <p className="text-xs text-slate-500">
              Used for the approx. cost estimate on the broadcast review step (excl. GST).
            </p>
          </div>
          <div className="space-y-1.5">
            <Label className="text-slate-300">Send rate (messages/second)</Label>
            <Input
              type="number"
              min={1}
              max={20}
              step={1}
              value={sendRate}
              onChange={(e) => setSendRate(e.target.value)}
              className="bg-slate-800 border-slate-700 text-white"
            />
            <p className="text-xs text-slate-500">
              How fast the background worker sends a broadcast. 1-20, snapshotted onto each new
              broadcast at creation time — changing this later doesn&apos;t affect one already
              queued or sending.
            </p>
          </div>
        </CardContent>
      </Card>

      <Button
        onClick={handleSave}
        disabled={saving}
        className="bg-primary hover:bg-primary/90 text-primary-foreground"
      >
        {saving ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <Save className="size-4" />
        )}
        Save Consent Settings
      </Button>
    </div>
  );
}
