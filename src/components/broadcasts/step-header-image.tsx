'use client';

import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { MessageTemplate } from '@/types';
import { buildPreviewText, SAMPLE_CONTACT, type VariableMapping } from '@/lib/broadcasts/variables';
import { prepareHeaderImage, HeaderImageError } from '@/lib/broadcasts/image-upload';
import { WhatsAppPreviewBubble } from '@/components/broadcasts/whatsapp-preview-bubble';
import { Button } from '@/components/ui/button';
import { ArrowLeft, ArrowRight, Eye, ImageUp, Loader2, X } from 'lucide-react';

interface StepHeaderImageProps {
  template: MessageTemplate;
  variables: Record<string, VariableMapping>;
  imageUrl: string | null;
  onImageUrlChange: (url: string | null) => void;
  onNext: () => void;
  onBack: () => void;
}

/** Defensive, preview-only read of the template's buttons JSONB —
 *  that column is otherwise unparsed/unused anywhere in the app
 *  today, so this makes no assumption beyond "if there's a first
 *  entry with a .text, show it as a button pill." Real button
 *  click-tracking is T8's job, not this preview's. */
function firstButtonLabel(template: MessageTemplate): string | undefined {
  const first = template.buttons?.[0];
  const text = first && typeof first === 'object' ? (first as { text?: unknown }).text : undefined;
  return typeof text === 'string' && text ? text : undefined;
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-z0-9.\-_]+/gi, '-').toLowerCase();
}

/**
 * The wizard step shown when the selected template has an IMAGE
 * header (T7) — inserted between Personalize and Send so the live
 * preview below can already show the body text filled in.
 *
 * Drag-and-drop or a plain file picker; validated + auto-compressed
 * client-side (src/lib/broadcasts/image-upload.ts) before upload to
 * the `broadcast-images` Supabase Storage bucket (migration 019).
 * The resulting public URL is handed back to the wizard, which sends
 * it to the create-broadcast route — that route uploads the SAME
 * image to Meta once and reuses the resulting media id for every
 * recipient (see src/app/api/whatsapp/broadcast/route.ts).
 */
export function StepHeaderImage({
  template,
  variables,
  imageUrl,
  onImageUrlChange,
  onNext,
  onBack,
}: StepHeaderImageProps) {
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const previewText = useMemo(
    () => buildPreviewText(template, variables, SAMPLE_CONTACT),
    [template, variables],
  );
  const buttonLabel = useMemo(() => firstButtonLabel(template), [template]);

  async function handleFile(file: File) {
    setUploading(true);
    try {
      const prepared = await prepareHeaderImage(file);

      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const userId = session?.user?.id;
      if (!userId) throw new Error('You are not signed in.');

      const path = `${userId}/${Date.now()}-${sanitizeFilename(file.name || 'header.jpg')}`;
      const { error: uploadError } = await supabase.storage
        .from('broadcast-images')
        .upload(path, prepared, { contentType: prepared.type || file.type });
      if (uploadError) throw uploadError;

      const {
        data: { publicUrl },
      } = supabase.storage.from('broadcast-images').getPublicUrl(path);
      onImageUrlChange(publicUrl);
    } catch (err) {
      const message =
        err instanceof HeaderImageError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Failed to upload image';
      toast.error(message);
    } finally {
      setUploading(false);
    }
  }

  function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
    e.target.value = '';
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-white">Header Image</h2>
        <p className="mt-1 text-sm text-slate-400">
          This template needs an image header — upload the picture to send with it. JPEG or
          PNG, up to 5 MB (larger images are compressed automatically).
        </p>
      </div>

      {!imageUrl ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-10 text-center transition-colors ${
            dragActive
              ? 'border-primary bg-primary/5'
              : 'border-slate-700 bg-slate-900/50 hover:border-slate-600'
          }`}
        >
          {uploading ? (
            <>
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
              <p className="text-sm text-slate-400">Uploading…</p>
            </>
          ) : (
            <>
              <ImageUp className="h-8 w-8 text-slate-500" />
              <p className="text-sm font-medium text-white">
                Drag and drop an image, or click to browse
              </p>
              <p className="text-xs text-slate-500">JPEG or PNG, up to 5 MB</p>
            </>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png"
            onChange={handleInputChange}
            className="hidden"
          />
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <p className="mb-1.5 text-xs font-medium text-slate-400">1.91:1 (banner)</p>
              <div className="aspect-[1.91/1] w-full overflow-hidden rounded-lg border border-slate-800 bg-slate-900">
                {/* eslint-disable-next-line @next/next/no-img-element -- dynamic Storage URL, crop preview only */}
                <img src={imageUrl} alt="" className="h-full w-full object-cover" />
              </div>
            </div>
            <div>
              <p className="mb-1.5 text-xs font-medium text-slate-400">Square</p>
              <div className="aspect-square w-full overflow-hidden rounded-lg border border-slate-800 bg-slate-900">
                {/* eslint-disable-next-line @next/next/no-img-element -- dynamic Storage URL, crop preview only */}
                <img src={imageUrl} alt="" className="h-full w-full object-cover" />
              </div>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onImageUrlChange(null)}
            className="border-slate-700 text-slate-300 hover:bg-slate-800"
          >
            <X className="h-3.5 w-3.5" />
            Remove &amp; choose another
          </Button>
        </div>
      )}

      {/* Live Preview — same bubble as Personalize, now with the
          header image, footer, and button pill too. */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4">
        <div className="mb-3 flex items-center gap-2">
          <Eye className="h-4 w-4 text-primary" />
          <p className="text-sm font-medium text-white">Live Preview</p>
          <span className="text-xs text-slate-500">(sample contact)</span>
        </div>
        <WhatsAppPreviewBubble
          headerImageUrl={imageUrl}
          bodyText={previewText}
          footerText={template.footer_text}
          buttonLabel={buttonLabel}
        />
      </div>

      <div className="flex items-center justify-between border-t border-slate-800 pt-4">
        <Button variant="outline" onClick={onBack} className="border-slate-700 text-slate-300">
          <ArrowLeft className="h-4 w-4" />
          Back
        </Button>
        <Button
          onClick={onNext}
          disabled={!imageUrl || uploading}
          className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          Next
          <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
