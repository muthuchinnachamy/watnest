'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { MessageTemplate } from '@/types';
import { resolveBroadcastAudience, type AudienceConfig } from '@/lib/broadcasts/audience';
import { getBusinessIdForUser } from '@/lib/whatsapp/account-resolver';
import {
  BUTTON_ACTIONS,
  BUTTON_ACTION_LABELS,
  DEFAULT_REPLY_TEMPLATES,
  type ButtonActionConfig,
} from '@/lib/broadcasts/button-actions';
import type { ButtonAction } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ArrowLeft, Send, Loader2, Users, Save, CalendarClock, MousePointerClick } from 'lucide-react';

const DEFAULT_MARKETING_RATE = 0.86;

interface Step4Props {
  name: string;
  onNameChange: (name: string) => void;
  template: MessageTemplate;
  audience: AudienceConfig;
  /** ISO datetime, or null for "send now". */
  scheduledAt: string | null;
  onScheduledAtChange: (iso: string | null) => void;
  /** null = no quick-reply button on this broadcast (T8). */
  buttonAction: ButtonActionConfig | null;
  onButtonActionChange: (config: ButtonActionConfig | null) => void;
  onSend: () => void;
  onSaveDraft?: () => void;
  onBack: () => void;
  isProcessing: boolean;
}

/** <input type="datetime-local"> wants "YYYY-MM-DDTHH:mm" in local
 *  time, with no timezone suffix — distinct from the ISO string
 *  (UTC, with seconds + "Z") this component stores and sends. */
function isoToLocalInputValue(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function Step4ScheduleSend({
  name,
  onNameChange,
  template,
  audience,
  scheduledAt,
  onScheduledAtChange,
  buttonAction,
  onButtonActionChange,
  onSend,
  onSaveDraft,
  onBack,
  isProcessing,
}: Step4Props) {
  const [showConfirm, setShowConfirm] = useState(false);
  const [estimatedReach, setEstimatedReach] = useState<number>(0);
  const [loadingReach, setLoadingReach] = useState(true);
  const [marketingRate, setMarketingRate] = useState<number>(DEFAULT_MARKETING_RATE);

  useEffect(() => {
    async function calculateReach() {
      setLoadingReach(true);
      try {
        const supabase = createClient();
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const userId = session?.user?.id;
        if (!userId) {
          setEstimatedReach(0);
          return;
        }
        const businessId = await getBusinessIdForUser(supabase, userId).catch(() => null);
        if (!businessId) {
          setEstimatedReach(0);
          return;
        }

        const [{ data: settingsRow }, partition] = await Promise.all([
          supabase
            .from('consent_settings')
            .select('marketing_rate')
            .eq('business_id', businessId)
            .maybeSingle(),
          resolveBroadcastAudience(supabase, userId, businessId, audience, {
            templateCategory: template.category,
          }),
        ]);

        setMarketingRate(settingsRow?.marketing_rate ?? DEFAULT_MARKETING_RATE);
        setEstimatedReach(partition.eligible.length);
      } finally {
        setLoadingReach(false);
      }
    }

    calculateReach();
  }, [audience, template.category]);

  const estimatedCost = estimatedReach * marketingRate;

  const audienceLabel =
    audience.type === 'all'
      ? 'All Contacts'
      : audience.type === 'tags'
        ? `Tags (${audience.tagIds?.length ?? 0} selected)`
        : audience.type === 'csv'
          ? 'CSV Upload'
          : 'Custom';

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-white">Review & Send</h2>
        <p className="mt-1 text-sm text-slate-400">
          Name your broadcast, review the details, and send.
        </p>
      </div>

      {/* Broadcast Name */}
      <div>
        <label className="mb-1.5 block text-sm font-medium text-white">Broadcast Name</label>
        <Input
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          placeholder="e.g. Summer Sale Announcement"
          className="border-slate-700 bg-slate-800 text-white placeholder:text-slate-500"
        />
      </div>

      {/* Schedule */}
      <div>
        <label className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-white">
          <CalendarClock className="h-4 w-4 text-slate-400" />
          Send time
        </label>
        <Input
          type="datetime-local"
          value={isoToLocalInputValue(scheduledAt)}
          onChange={(e) => {
            const local = e.target.value;
            onScheduledAtChange(local ? new Date(local).toISOString() : null);
          }}
          className="border-slate-700 bg-slate-800 text-white [color-scheme:dark]"
        />
        <p className="mt-1 text-xs text-slate-500">
          {scheduledAt
            ? `Scheduled for ${new Date(scheduledAt).toLocaleString()}.`
            : 'Leave blank to send as soon as the broadcast is queued.'}
        </p>
      </div>

      {/* Button action (T8) — "Claim offer" for shops, "Book site
          visit" for builders, "Get details" / "Send price list" for
          showrooms. Tracked end-to-end in button_responses; see
          /responses and this broadcast's Responses tab. */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
        <label className="flex items-center gap-1.5 text-sm font-medium text-white">
          <MousePointerClick className="h-4 w-4 text-slate-400" />
          Button action
          <span className="text-xs font-normal text-slate-500">(optional)</span>
        </label>
        <Select
          value={buttonAction?.action ?? 'none'}
          onValueChange={(val) =>
            onButtonActionChange(val === 'none' ? null : { action: val as ButtonAction })
          }
        >
          <SelectTrigger className="w-full border-slate-700 bg-slate-800 text-white">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="border-slate-700 bg-slate-800">
            <SelectItem value="none">No button</SelectItem>
            {BUTTON_ACTIONS.map((action) => (
              <SelectItem key={action} value={action}>
                {BUTTON_ACTION_LABELS[action]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {buttonAction && (
          <div className="space-y-3 border-t border-slate-800 pt-3">
            {buttonAction.action === 'claim_offer' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-400">
                    Offer code prefix
                  </label>
                  <Input
                    value={buttonAction.offerCodePrefix ?? ''}
                    onChange={(e) =>
                      onButtonActionChange({ ...buttonAction, offerCodePrefix: e.target.value })
                    }
                    placeholder="OFFER"
                    className="border-slate-700 bg-slate-800 text-white placeholder:text-slate-500"
                  />
                  <p className="mt-1 text-xs text-slate-500">Codes look like PREFIX-1234.</p>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-400">
                    Valid until
                  </label>
                  <Input
                    type="datetime-local"
                    value={isoToLocalInputValue(buttonAction.actionValidUntil ?? null)}
                    onChange={(e) => {
                      const local = e.target.value;
                      onButtonActionChange({
                        ...buttonAction,
                        actionValidUntil: local ? new Date(local).toISOString() : null,
                      });
                    }}
                    className="border-slate-700 bg-slate-800 text-white [color-scheme:dark]"
                  />
                  <p className="mt-1 text-xs text-slate-500">
                    A tap after this gets a polite &quot;offer ended&quot; reply instead.
                  </p>
                </div>
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-400">
                Reply — English
              </label>
              <Textarea
                value={buttonAction.actionReplyEn ?? ''}
                onChange={(e) => onButtonActionChange({ ...buttonAction, actionReplyEn: e.target.value })}
                placeholder={DEFAULT_REPLY_TEMPLATES[buttonAction.action].en}
                className="min-h-[60px] border-slate-700 bg-slate-800 text-white placeholder:text-slate-500"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-400">
                Reply — Tamil
              </label>
              <Textarea
                value={buttonAction.actionReplyTa ?? ''}
                onChange={(e) => onButtonActionChange({ ...buttonAction, actionReplyTa: e.target.value })}
                placeholder={DEFAULT_REPLY_TEMPLATES[buttonAction.action].ta}
                className="min-h-[60px] border-slate-700 bg-slate-800 text-white placeholder:text-slate-500"
              />
            </div>
            <p className="text-xs text-slate-500">
              Leave blank to use the default shown above. Placeholders:{' '}
              <code className="text-slate-300">{'{name}'}</code>,{' '}
              <code className="text-slate-300">{'{shop}'}</code>
              {buttonAction.action === 'claim_offer' && (
                <>
                  , <code className="text-slate-300">{'{code}'}</code>,{' '}
                  <code className="text-slate-300">{'{date}'}</code>
                </>
              )}
              .
            </p>
          </div>
        )}
      </div>

      {/* Summary Card */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
        <p className="text-sm font-medium text-white">Summary</p>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-xs text-slate-400">Template</p>
            <p className="text-white">{template.name}</p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Audience</p>
            <p className="text-white">{audienceLabel}</p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Estimated Reach</p>
            <div className="flex items-center gap-1.5">
              {loadingReach ? (
                <Loader2 className="h-3 w-3 animate-spin text-primary" />
              ) : (
                <>
                  <Users className="h-3.5 w-3.5 text-primary" />
                  <p className="font-medium text-white">{estimatedReach.toLocaleString()}</p>
                </>
              )}
            </div>
          </div>
          <div>
            <p className="text-xs text-slate-400">Language</p>
            <p className="text-white">{template.language ?? 'en_US'}</p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Estimated Cost</p>
            <p className="text-white">
              {loadingReach ? (
                <Loader2 className="h-3 w-3 animate-spin text-primary" />
              ) : (
                <>
                  ₹{estimatedCost.toFixed(2)}{' '}
                  <span className="text-xs text-slate-500">approx., excl. GST</span>
                </>
              )}
            </p>
          </div>
        </div>
      </div>

      {/* Queueing overlay — actual sending happens server-side via the
          scheduled worker (T6), so there's no granular progress to
          show here; the detail page picks up live progress via
          Realtime right after this. */}
      {isProcessing && (
        <div className="flex items-center gap-2 rounded-xl border border-primary/20 bg-primary/5 p-4">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          <p className="text-sm font-medium text-white">Queueing broadcast...</p>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-4">
        <Button
          variant="outline"
          onClick={onBack}
          disabled={isProcessing}
          className="border-slate-700 text-slate-300"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </Button>

        <div className="flex items-center gap-2">
          {onSaveDraft && (
            <Button
              variant="outline"
              onClick={onSaveDraft}
              disabled={!name.trim() || isProcessing}
              className="border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              Save as Draft
            </Button>
          )}

          <Dialog open={showConfirm} onOpenChange={setShowConfirm}>
          <DialogTrigger
            render={
              <Button
                disabled={!name.trim() || isProcessing}
                className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              />
            }
          >
            <Send className="h-4 w-4" />
            {scheduledAt ? 'Schedule Broadcast' : 'Send Broadcast'}
          </DialogTrigger>
          <DialogContent className="border-slate-700 bg-slate-900 sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-white">Confirm Broadcast</DialogTitle>
              <DialogDescription className="text-slate-400">
                You are about to queue this broadcast for{' '}
                <span className="font-medium text-white">{estimatedReach.toLocaleString()}</span>{' '}
                contacts using the{' '}
                <span className="font-medium text-white">{template.name}</span> template
                {scheduledAt ? (
                  <>
                    , to go out at{' '}
                    <span className="font-medium text-white">
                      {new Date(scheduledAt).toLocaleString()}
                    </span>
                  </>
                ) : (
                  ', sending shortly'
                )}
                . This action cannot be undone.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setShowConfirm(false)}
                className="border-slate-700 text-slate-300"
              >
                Cancel
              </Button>
              <Button
                onClick={() => {
                  setShowConfirm(false);
                  onSend();
                }}
                className="bg-primary text-primary-foreground hover:bg-primary/90"
              >
                <Send className="h-4 w-4" />
                {scheduledAt ? 'Confirm & Schedule' : 'Confirm & Send'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        </div>
      </div>
    </div>
  );
}
