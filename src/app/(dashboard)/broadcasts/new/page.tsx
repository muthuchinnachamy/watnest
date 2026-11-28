'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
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
import { Check } from 'lucide-react';

type StepKey = 'template' | 'audience' | 'personalize' | 'image' | 'send';
interface StepDef {
  label: string;
  key: StepKey;
}

export default function NewBroadcastPage() {
  const router = useRouter();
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
   * can revisit it via the list page to finish the flow later. We
   * don't persist the in-progress audience/variable config here
   * because the current schema doesn't carry it past `audience_filter`
   * and `template_variables`; those are enough for the user to
   * recognize the draft but not to exactly round-trip into the wizard.
   * A full resume-draft UX is a future polish.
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

    const { error } = await supabase.from('broadcasts').insert({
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

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-white">New Broadcast</h1>
        <p className="mt-1 text-sm text-slate-400">
          Create and send a broadcast message to your contacts.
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
