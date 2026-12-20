'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useBusinessRole } from '@/hooks/use-business-role';
import { toast } from 'sonner';
import { MessageTemplate } from '@/types';
import { Step1ChooseTemplate } from '@/components/broadcasts/step1-choose-template';
import { Step2SelectAudience } from '@/components/broadcasts/step2-select-audience';
import { Step3Personalize } from '@/components/broadcasts/step3-personalize';
import { StepHeaderImage } from '@/components/broadcasts/step-header-image';
import { Step4ScheduleSend } from '@/components/broadcasts/step4-schedule-send';
import { useBroadcastSending } from '@/hooks/use-broadcast-sending';
import type { AudienceConfig } from '@/lib/broadcasts/audience';
import type { VariableMapping } from '@/lib/broadcasts/variables';
import type { ButtonActionConfig } from '@/lib/broadcasts/button-actions';
import { Check, Loader2 } from 'lucide-react';

type StepKey = 'template' | 'audience' | 'personalize' | 'image' | 'send';
interface StepDef {
  label: string;
  key: StepKey;
}

export default function NewBroadcastPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const draftId = searchParams.get('draftId');
  const duplicateFrom = searchParams.get('duplicateFrom');
  const { createAndSendBroadcast, isProcessing } = useBroadcastSending();
  const { businessId } = useBusinessRole();

  const [currentStep, setCurrentStep] = useState(0);
  const [template, setTemplate] = useState<MessageTemplate | null>(null);
  const [audience, setAudience] = useState<AudienceConfig>({ type: 'all' });
  const [variables, setVariables] = useState<Record<string, VariableMapping>>({});
  const [name, setName] = useState('');
  const [scheduledAt, setScheduledAt] = useState<string | null>(null);
  const [headerImageUrl, setHeaderImageUrl] = useState<string | null>(null);
  const [buttonAction, setButtonAction] = useState<ButtonActionConfig | null>(null);
  const [hydratingDraft, setHydratingDraft] = useState(!!draftId || !!duplicateFrom);

  // Resume-draft (fixes "can't edit a saved draft's audience/contacts")
  // and Duplicate (fixes "every send needs a from-scratch broadcast,
  // can't reuse one with a different image/video") both load an
  // existing broadcast row + its template and hydrate the wizard state
  // from it — they differ only in a few details handled below:
  //  - draftId requires status === 'draft' and updates that same row
  //    in place (see handleSaveDraft/handleSend); duplicateFrom accepts
  //    any status and always creates a brand new broadcast, leaving
  //    the source untouched.
  //  - duplicateFrom clears the old schedule (a past timestamp isn't
  //    useful) and suffixes the name with " (Copy)" so the list page
  //    doesn't show two identically-named broadcasts.
  // audience_filter only ever persisted {type, tagIds} (see
  // handleSaveDraft below), so a source saved with a custom_field/csv
  // audience can't fully round-trip — it falls back to 'all' with a
  // heads-up toast rather than silently sending to the wrong people.
  useEffect(() => {
    const sourceId = draftId ?? duplicateFrom;
    const mode = draftId ? 'draft' : duplicateFrom ? 'duplicate' : null;
    if (!sourceId || !mode) return;
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const { data: draft, error } = await supabase
        .from('broadcasts')
        .select('*')
        .eq('id', sourceId)
        .maybeSingle();

      if (cancelled) return;
      if (error || !draft) {
        toast.error(mode === 'draft' ? 'Could not load that draft.' : 'Could not load that broadcast.');
        router.push('/broadcasts');
        return;
      }
      if (mode === 'draft' && draft.status !== 'draft') {
        toast.error('That broadcast is no longer a draft.');
        router.push(`/broadcasts/${sourceId}`);
        return;
      }

      const { data: tpl } = await supabase
        .from('message_templates')
        .select('*')
        .eq('name', draft.template_name)
        .eq('language', draft.template_language)
        .maybeSingle();
      if (cancelled) return;
      if (!tpl) {
        toast.error('This broadcast’s template no longer exists — pick a new one.');
      } else {
        setTemplate(tpl as MessageTemplate);
      }

      setName(mode === 'duplicate' ? `${draft.name ?? ''} (Copy)`.trim() : draft.name ?? '');
      setVariables((draft.template_variables as Record<string, VariableMapping>) ?? {});
      setScheduledAt(mode === 'duplicate' ? null : draft.scheduled_at ?? null);
      setHeaderImageUrl(draft.header_image_url ?? null);

      const filter = (draft.audience_filter ?? {}) as { type?: string; tagIds?: string[] };
      if (filter.type === 'all' || filter.type === 'tags') {
        setAudience({ type: filter.type, tagIds: filter.tagIds });
      } else if (filter.type) {
        toast.message('This broadcast’s audience filter could not be fully restored — please reselect it.');
      }

      if (draft.button_action) {
        setButtonAction({
          action: draft.button_action,
          offerCodePrefix: draft.offer_code_prefix ?? undefined,
          actionValidUntil: draft.action_valid_until ?? undefined,
          actionReplyEn: draft.action_reply_en ?? undefined,
          actionReplyTa: draft.action_reply_ta ?? undefined,
        });
      }

      // Resuming a draft to fix contacts is the reported need, so jump
      // straight to Audience; duplicating starts at Template so every
      // step (including the image/video) gets a chance to be reviewed
      // or swapped before sending.
      setCurrentStep(mode === 'draft' ? 1 : 0);
      setHydratingDraft(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [draftId, duplicateFrom, router]);

  // The Image step (T7) only exists for a template with an IMAGE
  // header, inserted between Personalize and Send — by then the
  // body text is already filled in, so its live preview can show it.
  const steps: StepDef[] = useMemo(() => {
    const base: StepDef[] = [
      { label: 'Template', key: 'template' },
      { label: 'Audience', key: 'audience' },
      { label: 'Personalize', key: 'personalize' },
    ];
    if (template?.header_type === 'image') {
      base.push({ label: 'Image', key: 'image' });
    }
    base.push({ label: 'Send', key: 'send' });
    return base;
  }, [template?.header_type]);

  const stepKey = steps[currentStep]?.key ?? 'template';

  async function handleSend() {
    if (!template) return;

    try {
      const broadcastId = await createAndSendBroadcast({
        name,
        template,
        audience,
        variables,
        scheduledAt,
        headerImageUrl,
        buttonAction,
      });
      // Sending itself now happens server-side via the queued worker
      // (T6) — this just confirms the broadcast was queued, then hands
      // off to the detail page's Realtime-driven progress view.
      toast.success(scheduledAt ? 'Broadcast scheduled' : 'Broadcast queued — sending shortly');

      // Editing a draft sends by creating a fresh broadcast (above) —
      // the draft row itself never had recipients, so deleting it here
      // (best-effort; a failure here shouldn't block navigating to the
      // broadcast that DID send) just removes the now-redundant draft.
      if (draftId) {
        const supabase = createClient();
        await supabase.from('broadcasts').delete().eq('id', draftId).eq('status', 'draft');
      }

      router.push(`/broadcasts/${broadcastId}`);
    } catch (err) {
      // Previously swallowed with console.error — the wizard would
      // just no-op, leaving the user confused. Surface the reason.
      const message = err instanceof Error ? err.message : 'Broadcast failed';
      console.error('Broadcast failed:', err);
      toast.error(message);
    }
  }

  /**
   * Writes a draft broadcast row — no recipients, no sending. The user
   * can revisit it via the list page's Edit action (draftId=... on
   * this page) to finish the flow later — see the hydration effect
   * above. We still don't persist the in-progress audience config
   * beyond `audience_filter`'s {type, tagIds} shape, so a custom_field/
   * csv audience can't be exactly round-tripped on resume; the
   * hydration effect falls back to a reselect prompt for those.
   */
  async function handleSaveDraft() {
    if (!template || !name.trim()) {
      toast.error('Give the broadcast a name before saving a draft.');
      return;
    }
    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) {
      toast.error('Not signed in.');
      return;
    }

    const draftRow = {
      user_id: user.id,
      business_id: businessId,
      name: name.trim(),
      template_name: template.name,
      template_language: template.language ?? 'en_US',
      template_variables: variables,
      audience_filter: {
        type: audience.type,
        tagIds: audience.tagIds,
      },
      header_image_url: headerImageUrl,
      button_action: buttonAction?.action ?? null,
      offer_code_prefix: buttonAction?.offerCodePrefix ?? null,
      action_valid_until: buttonAction?.actionValidUntil ?? null,
      action_reply_en: buttonAction?.actionReplyEn ?? null,
      action_reply_ta: buttonAction?.actionReplyTa ?? null,
      status: 'draft',
    };

    const { error } = draftId
      ? await supabase.from('broadcasts').update(draftRow).eq('id', draftId).eq('status', 'draft')
      : await supabase.from('broadcasts').insert({
          ...draftRow,
          total_recipients: 0,
          sent_count: 0,
          delivered_count: 0,
          read_count: 0,
          replied_count: 0,
          failed_count: 0,
        });

    if (error) {
      toast.error(`Failed to save draft: ${error.message}`);
      return;
    }
    toast.success('Draft saved');
    router.push('/broadcasts');
  }

  if (hydratingDraft) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-white">
          {draftId ? 'Edit Draft' : duplicateFrom ? 'Duplicate Broadcast' : 'New Broadcast'}
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          {draftId
            ? 'Update this draft, then send or save it again.'
            : duplicateFrom
              ? 'Pre-filled from the original — swap the image, video or any other detail, then send.'
              : 'Create and send a broadcast message to your contacts.'}
        </p>
      </div>

      {/* Step Indicator */}
      <div className="flex items-center justify-between">
        {steps.map((step, index) => {
          const isActive = index === currentStep;
          const isCompleted = index < currentStep;

          return (
            <div key={step.key} className="flex flex-1 items-center">
              <div className="flex items-center gap-2">
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-medium transition-all ${
                    isCompleted
                      ? 'bg-primary text-primary-foreground'
                      : isActive
                        ? 'border-2 border-primary bg-primary/10 text-primary'
                        : 'border border-slate-700 bg-slate-800 text-slate-500'
                  }`}
                >
                  {isCompleted ? <Check className="h-4 w-4" /> : index + 1}
                </div>
                <span
                  className={`hidden text-sm font-medium sm:block ${
                    isActive ? 'text-white' : isCompleted ? 'text-primary' : 'text-slate-500'
                  }`}
                >
                  {step.label}
                </span>
              </div>
              {index < steps.length - 1 && (
                <div
                  className={`mx-3 h-px flex-1 ${
                    index < currentStep ? 'bg-primary' : 'bg-slate-800'
                  }`}
                />
              )}
            </div>
          );
        })}
      </div>

      {/* Step Content */}
      <div className="relative min-h-[400px]">
        <div
          className="transition-all duration-300 ease-in-out"
          style={{
            opacity: isProcessing ? 0.6 : 1,
            pointerEvents: isProcessing ? 'none' : 'auto',
          }}
        >
          {stepKey === 'template' && (
            <Step1ChooseTemplate
              selectedTemplate={template}
              onSelect={setTemplate}
              onNext={() => setCurrentStep((s) => s + 1)}
              onBack={() => router.push('/broadcasts')}
            />
          )}
          {stepKey === 'audience' && (
            <Step2SelectAudience
              audience={audience}
              onUpdate={setAudience}
              templateCategory={template?.category}
              onNext={() => setCurrentStep((s) => s + 1)}
              onBack={() => setCurrentStep((s) => s - 1)}
            />
          )}
          {stepKey === 'personalize' && template && (
            <Step3Personalize
              template={template}
              variables={variables}
              onUpdate={setVariables}
              onNext={() => setCurrentStep((s) => s + 1)}
              onBack={() => setCurrentStep((s) => s - 1)}
            />
          )}
          {stepKey === 'image' && template && (
            <StepHeaderImage
              template={template}
              variables={variables}
              imageUrl={headerImageUrl}
              onImageUrlChange={setHeaderImageUrl}
              onNext={() => setCurrentStep((s) => s + 1)}
              onBack={() => setCurrentStep((s) => s - 1)}
            />
          )}
          {stepKey === 'send' && template && (
            <Step4ScheduleSend
              name={name}
              onNameChange={setName}
              template={template}
              audience={audience}
              scheduledAt={scheduledAt}
              onScheduledAtChange={setScheduledAt}
              buttonAction={buttonAction}
              onButtonActionChange={setButtonAction}
              onSend={handleSend}
              onSaveDraft={handleSaveDraft}
              onBack={() => setCurrentStep((s) => s - 1)}
              isProcessing={isProcessing}
            />
          )}
        </div>
      </div>
    </div>
  );
}
