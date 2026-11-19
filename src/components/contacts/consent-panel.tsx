'use client';

import { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { toast } from 'sonner';
import { recordOptIn, CONSENT_SOURCES, type ConsentSource } from '@/lib/contacts/consent';
import type { Contact, ContactConsentEvent } from '@/types';
import { ConsentBadge } from '@/components/contacts/consent-badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Loader2, ShieldCheck, Clock } from 'lucide-react';

const SOURCE_LABELS: Record<ConsentSource, string> = {
  qr: 'QR code',
  link: 'Opt-in link',
  broadcast_yes: 'Replied YES to broadcast',
  import: 'CSV import',
  manual: 'Manual entry',
  bill: 'Printed on bill',
  referral: 'Referral',
  keyword: 'Replied with a keyword (e.g. STOP)',
};

const EVENT_LABELS: Record<string, string> = {
  opt_in: 'Opted in',
  opt_out: 'Opted out',
  reset: 'Reset to pending',
};

function sourceLabel(source: string | null | undefined): string | null {
  if (!source) return null;
  return SOURCE_LABELS[source as ConsentSource] ?? source;
}

interface ConsentPanelProps {
  contact: Contact;
  /** Re-fetches the parent's contact row after a successful consent change. */
  onUpdated: () => void;
}

export function ConsentPanel({ contact, onUpdated }: ConsentPanelProps) {
  const supabase = createClient();

  const [events, setEvents] = useState<ContactConsentEvent[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [source, setSource] = useState<ConsentSource>('manual');
  const [consentText, setConsentText] = useState('');
  const [saving, setSaving] = useState(false);

  const fetchEvents = useCallback(async () => {
    setLoadingEvents(true);
    const { data } = await supabase
      .from('contact_consent_events')
      .select('*')
      .eq('contact_id', contact.id)
      .order('created_at', { ascending: false });
    setEvents(data ?? []);
    setLoadingEvents(false);
  }, [contact.id, supabase]);

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  async function handleMarkOptedIn() {
    if (!consentText.trim()) {
      toast.error('Enter the consent text the customer agreed to');
      return;
    }
    setSaving(true);
    try {
      await recordOptIn(supabase, {
        contactId: contact.id,
        source,
        consentText: consentText.trim(),
      });
      toast.success('Contact marked as opted-in');
      setFormOpen(false);
      setConsentText('');
      setSource('manual');
      fetchEvents();
      onUpdated();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update consent';
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Current status */}
      <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-slate-400" />
            <span className="text-sm font-medium text-white">Consent status</span>
          </div>
          <ConsentBadge status={contact.opt_in_status} />
        </div>
        <div className="text-xs text-slate-400 space-y-0.5">
          {contact.opt_in_status === 'yes' && contact.opt_in_at && (
            <p>Opted in {new Date(contact.opt_in_at).toLocaleString('en-IN')}</p>
          )}
          {contact.opt_in_status === 'no' && contact.opt_out_at && (
            <p>Opted out {new Date(contact.opt_out_at).toLocaleString('en-IN')}</p>
          )}
          {sourceLabel(contact.opt_in_source) && <p>Source: {sourceLabel(contact.opt_in_source)}</p>}
          {contact.consent_text && (
            <p className="italic text-slate-500">&quot;{contact.consent_text}&quot;</p>
          )}
        </div>

        {contact.opt_in_status !== 'yes' && !formOpen && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setFormOpen(true)}
            className="border-slate-700 text-slate-300 hover:bg-slate-800"
          >
            Mark as opted-in
          </Button>
        )}

        {formOpen && (
          <div className="space-y-2 pt-1">
            <div className="space-y-1.5">
              <Label className="text-slate-400 text-xs">Source</Label>
              <Select value={source} onValueChange={(val) => setSource(val as ConsentSource)}>
                <SelectTrigger className="w-full bg-slate-800 border-slate-700 text-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-slate-800 border-slate-700">
                  {CONSENT_SOURCES.map((s) => (
                    <SelectItem
                      key={s}
                      value={s}
                      className="text-white focus:bg-slate-700 focus:text-white"
                    >
                      {SOURCE_LABELS[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-slate-400 text-xs">Consent text</Label>
              <Textarea
                value={consentText}
                onChange={(e) => setConsentText(e.target.value)}
                placeholder='e.g. "Customer agreed in-store to receive offers on WhatsApp"'
                className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500 min-h-[60px] text-sm resize-none"
              />
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={handleMarkOptedIn}
                disabled={saving}
                className="bg-primary hover:bg-primary/90 text-primary-foreground"
              >
                {saving && <Loader2 className="size-3.5 animate-spin" />}
                Confirm opt-in
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setFormOpen(false)}
                disabled={saving}
                className="border-slate-700 text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* History */}
      <div className="space-y-2">
        <p className="text-xs font-medium text-slate-400 uppercase tracking-wider">
          Consent history
        </p>
        {loadingEvents ? (
          <div className="flex items-center justify-center py-6">
            <Loader2 className="size-5 animate-spin text-slate-500" />
          </div>
        ) : events.length === 0 ? (
          <p className="text-sm text-slate-500 text-center py-6">
            No consent events recorded yet.
          </p>
        ) : (
          <ul className="space-y-2">
            {events.map((event) => (
              <li
                key={event.id}
                className="rounded-lg border border-slate-700/50 bg-slate-800/30 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-white">
                    {EVENT_LABELS[event.event] ?? event.event}
                  </span>
                  <span className="flex items-center gap-1 text-xs text-slate-500">
                    <Clock className="size-3" />
                    {new Date(event.created_at).toLocaleString('en-IN')}
                  </span>
                </div>
                {sourceLabel(event.source) && (
                  <p className="text-xs text-slate-400 mt-1">Source: {sourceLabel(event.source)}</p>
                )}
                {event.consent_text && (
                  <p className="text-xs text-slate-500 italic mt-1">&quot;{event.consent_text}&quot;</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
