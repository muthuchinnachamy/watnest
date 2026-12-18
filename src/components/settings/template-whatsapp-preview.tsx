'use client';

import { Paperclip } from 'lucide-react';

interface TemplateWhatsAppPreviewProps {
  headerImageUrl?: string | null;
  /** Shown as a chip instead of a thumbnail — video/document headers
   *  have no inline preview, just the picked file's name. */
  headerMediaFileName?: string | null;
  /** Already variable-substituted — the caller owns {{n}} rendering. */
  headerText?: string | null;
  bodyText: string;
  footerText?: string | null;
  buttons: string[];
}

/**
 * Purely presentational WhatsApp-bubble mockup for the New Template
 * dialog's live preview — pulled out of template-create-dialog.tsx
 * to keep that file under the project's ~400-line guideline. Unlike
 * broadcasts/whatsapp-preview-bubble.tsx (one button, no header
 * text), this supports a text header and up to 3 quick-reply pills,
 * which a template can have but a broadcast send never does.
 */
export function TemplateWhatsAppPreview({
  headerImageUrl,
  headerMediaFileName,
  headerText,
  bodyText,
  footerText,
  buttons,
}: TemplateWhatsAppPreviewProps) {
  const visibleButtons = buttons.filter((b) => b.trim());

  return (
    <div className="rounded-lg bg-[#0e1a12] p-3">
      <div className="ml-auto max-w-[90%] overflow-hidden rounded-lg bg-primary/30 shadow-sm">
        {headerImageUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- local object URL, just a preview thumbnail
          <img src={headerImageUrl} alt="" className="aspect-[1.91/1] w-full object-cover" />
        )}
        {!headerImageUrl && headerMediaFileName && (
          <div className="flex items-center gap-2 border-b border-primary/20 px-3 py-2 text-xs text-primary/80">
            <Paperclip className="size-3.5 shrink-0" />
            <span className="truncate">{headerMediaFileName}</span>
          </div>
        )}
        <div className="px-3 py-2">
          {headerText && <p className="mb-1 text-sm font-semibold text-primary">{headerText}</p>}
          <p className="whitespace-pre-wrap text-sm text-primary">{bodyText}</p>
          {footerText && <p className="mt-1 text-xs text-primary/60">{footerText}</p>}
        </div>
        {visibleButtons.length > 0 && (
          <div className="border-t border-primary/20">
            {visibleButtons.map((label, i) => (
              <div
                key={i}
                className="border-primary/20 px-3 py-2 text-center text-sm font-medium text-primary"
                style={i > 0 ? { borderTopWidth: 1 } : undefined}
              >
                {label}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
