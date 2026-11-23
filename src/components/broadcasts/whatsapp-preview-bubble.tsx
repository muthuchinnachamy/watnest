'use client';

interface WhatsAppPreviewBubbleProps {
  /** Omit entirely for a text-only template (step3's existing preview). */
  headerImageUrl?: string | null;
  bodyText: string;
  footerText?: string | null;
  /** Rendered as a WhatsApp-style tappable pill under the bubble. */
  buttonLabel?: string | null;
}

/**
 * A single WhatsApp-chat-bubble mockup — header image, body, footer,
 * and a button pill, each optional. Shared by step3-personalize.tsx
 * (text-only, no header image — personalize happens before the image
 * is even chosen) and the new image-header wizard step (T7), which
 * renders the full thing once both the image and the variables are
 * known.
 */
export function WhatsAppPreviewBubble({
  headerImageUrl,
  bodyText,
  footerText,
  buttonLabel,
}: WhatsAppPreviewBubbleProps) {
  return (
    <div className="rounded-lg bg-[#0e1a12] p-3">
      <div className="ml-auto max-w-[85%] overflow-hidden rounded-lg bg-primary/30 shadow-sm">
        {headerImageUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- dynamic Supabase Storage URL, just a small preview thumbnail
          <img
            src={headerImageUrl}
            alt=""
            className="aspect-[1.91/1] w-full object-cover"
          />
        )}
        <div className="px-3 py-2">
          <p className="whitespace-pre-wrap text-sm text-primary">{bodyText}</p>
          {footerText && <p className="mt-1 text-xs text-primary/60">{footerText}</p>}
        </div>
        {buttonLabel && (
          <div className="border-t border-primary/20 px-3 py-2 text-center text-sm font-medium text-primary">
            {buttonLabel}
          </div>
        )}
      </div>
    </div>
  );
}
