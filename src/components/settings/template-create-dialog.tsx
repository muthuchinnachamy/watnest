'use client';

import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { prepareHeaderImage } from '@/lib/broadcasts/image-upload';
import { extractBodyVariableIndices } from '@/lib/whatsapp/templates';
import { normalizeTemplateName } from '@/lib/whatsapp/custom-template';
import { TemplateWhatsAppPreview } from '@/components/settings/template-whatsapp-preview';
import { TemplateButtonsEditor } from '@/components/settings/template-buttons-editor';
import { TemplateHeaderFields } from '@/components/settings/template-header-fields';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';

const MAX_BUTTONS = 3;

interface TemplateCreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: string;
  businessId: string | null;
  /** Refetch the parent's template list — called after either a
   *  successful Meta submission or a local draft save. */
  onCreated: () => void;
}

const MEDIA_MIME_ALLOWLIST: Record<'image' | 'video' | 'document', string[]> = {
  image: ['image/jpeg', 'image/png'],
  video: ['video/mp4', 'video/3gpp'],
  document: ['application/pdf'],
};

interface FormState {
  name: string;
  category: 'Marketing' | 'Utility';
  language: 'en' | 'ta';
  headerType: 'none' | 'text' | 'image' | 'video' | 'document';
  headerText: string;
  headerExample: string;
  bodyText: string;
  bodyExamples: string[];
  footerText: string;
  buttons: string[];
}

const emptyForm: FormState = {
  name: '',
  category: 'Marketing',
  language: 'en',
  headerType: 'none',
  headerText: '',
  headerExample: '',
  bodyText: '',
  bodyExamples: [],
  footerText: '',
  buttons: [],
};

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read the image file.'));
    reader.readAsDataURL(blob);
  });
}

/** Resizes a sample-values array to match the variable count found in
 *  the body/header text, keeping whatever the user already typed for
 *  the indices that still exist. */
function resizeExamples(prev: string[], count: number): string[] {
  return Array.from({ length: count }, (_, i) => prev[i] ?? '');
}

export function TemplateCreateDialog({ open, onOpenChange, userId, businessId, onCreated }: TemplateCreateDialogProps) {
  const [form, setForm] = useState<FormState>(emptyForm);
  const [headerMediaFile, setHeaderMediaFile] = useState<File | null>(null);
  const [headerImagePreviewUrl, setHeaderImagePreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const bodyIndices = useMemo(() => extractBodyVariableIndices(form.bodyText), [form.bodyText]);
  const headerIndices = useMemo(
    () => (form.headerType === 'text' ? extractBodyVariableIndices(form.headerText) : []),
    [form.headerType, form.headerText],
  );
  const normalizedName = useMemo(() => normalizeTemplateName(form.name), [form.name]);

  // Keep the sample-value arrays the same length as the variables
  // actually present in the text — Meta rejects a mismatch, and the
  // user shouldn't have to count braces themselves.
  useEffect(() => {
    setForm((f) => ({ ...f, bodyExamples: resizeExamples(f.bodyExamples, bodyIndices.length) }));
  }, [bodyIndices.length]);

  useEffect(() => {
    if (headerIndices.length === 0) setForm((f) => ({ ...f, headerExample: '' }));
  }, [headerIndices.length]);

  useEffect(() => {
    if (!headerMediaFile || form.headerType !== 'image') {
      setHeaderImagePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(headerMediaFile);
    setHeaderImagePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [headerMediaFile, form.headerType]);

  function resetForm() {
    setForm(emptyForm);
    setHeaderMediaFile(null);
    setFieldErrors({});
  }

  function previewBody(): string {
    let text = form.bodyText || 'Your message body will appear here.';
    bodyIndices.forEach((n, i) => {
      text = text.replaceAll(`{{${n}}}`, form.bodyExamples[i]?.trim() || `{{${n}}}`);
    });
    return text;
  }

  function previewHeader(): string {
    if (form.headerType !== 'text') return form.headerText;
    let text = form.headerText;
    headerIndices.forEach((n) => {
      text = text.replaceAll(`{{${n}}}`, form.headerExample.trim() || `{{${n}}}`);
    });
    return text;
  }

  function handleHeaderMediaPick(file: File | null) {
    if (!file) {
      setHeaderMediaFile(null);
      return;
    }
    if (form.headerType === 'image' || form.headerType === 'video' || form.headerType === 'document') {
      const allowed = MEDIA_MIME_ALLOWLIST[form.headerType];
      if (!allowed.includes(file.type)) {
        toast.error(`Header ${form.headerType} must be one of: ${allowed.join(', ')}.`);
        return;
      }
    }
    setHeaderMediaFile(file);
  }

  async function handleSubmitToMeta() {
    setFieldErrors({});
    if (!businessId) {
      toast.error('No business found for your account.');
      return;
    }
    if (!normalizedName) {
      setFieldErrors({ name: 'Template name is required.' });
      return;
    }
    if (!form.bodyText.trim()) {
      setFieldErrors({ bodyText: 'Body text is required.' });
      return;
    }
    if (bodyIndices.length > 0 && form.bodyExamples.some((e) => !e.trim())) {
      setFieldErrors({ bodyExamples: 'Every body variable needs a sample value.' });
      return;
    }
    if (form.headerType === 'text' && !form.headerText.trim()) {
      setFieldErrors({ headerText: 'Header text is required.' });
      return;
    }
    if (headerIndices.length > 0 && !form.headerExample.trim()) {
      setFieldErrors({ headerExample: 'Header variable needs a sample value.' });
      return;
    }
    const needsMedia = form.headerType === 'image' || form.headerType === 'video' || form.headerType === 'document';
    if (needsMedia && !headerMediaFile) {
      setFieldErrors({ headerMedia: `Header ${form.headerType} is required.` });
      return;
    }

    setSubmitting(true);
    try {
      let headerMediaDataUrl: string | undefined;
      if (needsMedia && headerMediaFile) {
        // Only an image goes through client-side compression — video/
        // document are sent as-is.
        const blob = form.headerType === 'image' ? await prepareHeaderImage(headerMediaFile) : headerMediaFile;
        headerMediaDataUrl = await blobToDataUrl(blob);
      }

      const res = await fetch('/api/whatsapp/templates/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessId,
          name: form.name,
          category: form.category,
          language: form.language,
          headerType: form.headerType,
          headerText: form.headerType === 'text' ? form.headerText : undefined,
          headerExample: headerIndices.length > 0 ? form.headerExample : undefined,
          bodyText: form.bodyText,
          bodyExamples: form.bodyExamples,
          footerText: form.footerText || undefined,
          buttons: form.buttons.length ? form.buttons : undefined,
          headerMediaDataUrl,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data?.field) setFieldErrors({ [data.field]: data.errorUserMsg || data.error });
        toast.error(data?.errorUserMsg || data?.error || 'Failed to submit template to Meta');
        return;
      }
      toast.success(`Submitted to WhatsApp — status: ${data.template?.status ?? 'Pending'}`);
      resetForm();
      onOpenChange(false);
      onCreated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit template to Meta');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveDraft() {
    if (!normalizedName) {
      toast.error('Template name is required');
      return;
    }
    if (!form.bodyText.trim()) {
      toast.error('Body text is required');
      return;
    }
    setSavingDraft(true);
    try {
      const supabase = createClient();
      const payload = {
        user_id: userId,
        business_id: businessId,
        name: normalizedName,
        category: form.category,
        language: form.language,
        body_text: form.bodyText.trim(),
        header_type: form.headerType === 'none' ? null : form.headerType,
        header_content: form.headerType === 'text' ? form.headerText.trim() || null : null,
        footer_text: form.footerText.trim() || null,
        status: 'Draft' as const,
      };
      const { error } = await supabase.from('message_templates').insert(payload);
      if (error) throw error;
      toast.success('Saved as a local draft — not sent to Meta yet');
      resetForm();
      onOpenChange(false);
      onCreated();
    } catch (err) {
      console.error('Save draft error:', err);
      toast.error('Failed to save draft');
    } finally {
      setSavingDraft(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) resetForm();
        onOpenChange(next);
      }}
    >
      <DialogContent className="bg-slate-900 border-slate-700 sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-white">New Message Template</DialogTitle>
          <DialogDescription className="text-slate-400">
            &quot;Submit to WhatsApp&quot; sends this to Meta for approval. &quot;Save as draft&quot; only
            keeps it here, locally — Meta never sees a draft.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-6 py-2 sm:grid-cols-2">
          <div className="space-y-4">
            <TemplateHeaderFields
              name={form.name}
              onNameChange={(name) => setForm({ ...form, name })}
              normalizedName={normalizedName}
              category={form.category}
              onCategoryChange={(category) => setForm({ ...form, category })}
              language={form.language}
              onLanguageChange={(language) => setForm({ ...form, language })}
              headerType={form.headerType}
              onHeaderTypeChange={(headerType) => setForm({ ...form, headerType })}
              headerText={form.headerText}
              onHeaderTextChange={(headerText) => setForm({ ...form, headerText })}
              headerExample={form.headerExample}
              onHeaderExampleChange={(headerExample) => setForm({ ...form, headerExample })}
              headerHasVariable={headerIndices.length > 0}
              headerMediaFileName={headerMediaFile?.name ?? null}
              onHeaderMediaPick={handleHeaderMediaPick}
              fieldErrors={fieldErrors}
            />

            <div className="space-y-2">
              <Label className="text-slate-300">Body Text</Label>
              <Textarea
                placeholder="Enter your template message body. Use {{1}}, {{2}} for variables."
                value={form.bodyText}
                onChange={(e) => setForm({ ...form, bodyText: e.target.value })}
                rows={4}
                className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500 resize-none"
              />
              {fieldErrors.bodyText && <p className="text-xs text-red-400">{fieldErrors.bodyText}</p>}
            </div>

            {bodyIndices.length > 0 && (
              <div className="space-y-2 rounded-md border border-slate-700 p-3">
                <Label className="text-slate-300 text-xs">Sample values (Meta requires one per variable)</Label>
                {bodyIndices.map((n, i) => (
                  <Input
                    key={n}
                    placeholder={`Sample value for {{${n}}}`}
                    value={form.bodyExamples[i] ?? ''}
                    onChange={(e) => {
                      const next = [...form.bodyExamples];
                      next[i] = e.target.value;
                      setForm({ ...form, bodyExamples: next });
                    }}
                    className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500"
                  />
                ))}
                {fieldErrors.bodyExamples && <p className="text-xs text-red-400">{fieldErrors.bodyExamples}</p>}
              </div>
            )}

            <div className="space-y-2">
              <Label className="text-slate-300">Footer Text</Label>
              <Input
                placeholder="Optional footer text"
                value={form.footerText}
                onChange={(e) => setForm({ ...form, footerText: e.target.value })}
                className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500"
              />
            </div>

            <TemplateButtonsEditor
              buttons={form.buttons}
              onChange={(buttons) => setForm({ ...form, buttons })}
              maxButtons={MAX_BUTTONS}
              error={fieldErrors.buttons}
            />
          </div>

          <div className="space-y-2">
            <Label className="text-slate-300">Live Preview</Label>
            <TemplateWhatsAppPreview
              headerImageUrl={form.headerType === 'image' ? headerImagePreviewUrl : null}
              headerMediaFileName={
                form.headerType === 'video' || form.headerType === 'document' ? headerMediaFile?.name ?? null : null
              }
              headerText={form.headerType === 'text' && form.headerText ? previewHeader() : null}
              bodyText={previewBody()}
              footerText={form.footerText || null}
              buttons={form.buttons}
            />
          </div>
        </div>

        <DialogFooter className="bg-slate-900 border-slate-700 flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="border-slate-700 text-slate-300 hover:bg-slate-800"
          >
            Cancel
          </Button>
          <Button
            variant="outline"
            onClick={handleSaveDraft}
            disabled={savingDraft || submitting}
            title="Saved locally only — not sent to Meta"
            className="border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800"
          >
            {savingDraft ? <Loader2 className="size-4 animate-spin" /> : null}
            Save as draft (not sent to Meta)
          </Button>
          <Button
            onClick={handleSubmitToMeta}
            disabled={submitting || savingDraft}
            className="bg-primary hover:bg-primary/90 text-primary-foreground"
          >
            {submitting ? <Loader2 className="size-4 animate-spin" /> : null}
            {submitting ? 'Submitting…' : 'Submit to WhatsApp'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
