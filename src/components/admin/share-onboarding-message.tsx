'use client';

import { useState } from 'react';
import { Copy, Check, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { sanitizePhoneForMeta } from '@/lib/whatsapp/phone-utils';

export type OnboardingConnectionType = 'coexistence' | 'api_only';

/**
 * P0 admin/client management Part H item 4: the WhatsApp-share
 * message an admin sends the client right after creating their
 * business — not sent by the platform itself (there's no contact for
 * them yet), just copy-pasted (or wa.me-linked) by the admin into
 * their own WhatsApp. The readiness checklist differs by
 * connection_type: coexistence keeps using the owner's existing
 * number/app, so it needs the 7-day history + WhatsApp PIN-off steps;
 * api_only needs a fresh, never-WhatsApp'd SIM instead.
 */
export function buildOnboardingShareMessage(args: {
  businessName: string;
  ownerName: string;
  loginUrl: string;
  connectionType: OnboardingConnectionType;
}): string {
  const { businessName, ownerName, loginUrl, connectionType } = args

  const checklistEn = connectionType === 'coexistence'
    ? `- WhatsApp Business app used on this number for 7+ days
- Turn OFF the Two-step verification PIN in the WhatsApp Business app (Settings → Account → Two-step verification)
- The Facebook login you manage your Business account with
- Add a payment card in WhatsApp Manager → Payment settings`
    : `- A new SIM/number that is NOT on any WhatsApp app
- The Facebook login you manage your Business account with
- A payment card to add in WhatsApp Manager → Payment settings`

  const checklistTa = connectionType === 'coexistence'
    ? `- இந்த நம்பரில் WhatsApp Business ஆப் 7+ நாட்களாகப் பயன்பாட்டில் இருக்க வேண்டும்
- WhatsApp Business ஆப்பில் Two-step verification PIN-ஐ OFF செய்யவும் (Settings → Account → Two-step verification)
- உங்கள் Business கணக்கை நிர்வகிக்கும் Facebook உள்நுழைவு
- WhatsApp Manager → Payment settings-இல் ஒரு payment card சேர்க்கவும்`
    : `- எந்த WhatsApp ஆப்பிலும் இல்லாத ஒரு புதிய சிம்/எண்
- உங்கள் Business கணக்கை நிர்வகிக்கும் Facebook உள்நுழைவு
- சேர்க்க ஒரு payment card`

  return `Hi ${ownerName}! 👋 Your Watnest WhatsApp CRM account for ${businessName} is ready.

Check your email for the Watnest invite and set your password, then log in at ${loginUrl}

Before we connect your WhatsApp number, please keep this ready:
${checklistEn}

வணக்கம் ${ownerName}! 👋 ${businessName}-க்கான உங்கள் Watnest WhatsApp CRM கணக்கு தயார்.

உங்கள் மெயிலில் Watnest அழைப்பைப் பார்த்து பாஸ்வேர்டை அமைத்து, ${loginUrl} இல் உள்நுழையவும்.

உங்கள் WhatsApp எண்ணை இணைக்கும் முன், இவற்றை தயார் வைத்திருங்கள்:
${checklistTa}`
}

export function ShareOnboardingMessage({
  businessName,
  ownerName,
  ownerPhone,
  loginUrl,
  connectionType,
}: {
  businessName: string;
  ownerName: string;
  ownerPhone: string;
  loginUrl: string;
  connectionType: OnboardingConnectionType;
}) {
  const [copied, setCopied] = useState(false)
  const message = buildOnboardingShareMessage({ businessName, ownerName, loginUrl, connectionType })
  const waLink = `https://wa.me/${sanitizePhoneForMeta(ownerPhone)}?text=${encodeURIComponent(message)}`

  async function handleCopy() {
    await navigator.clipboard.writeText(message)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-slate-400">
        Copy this and send it to the owner on WhatsApp — login link plus what to keep ready before connecting their number.
      </p>
      <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-700 bg-slate-950 p-3 text-xs text-slate-300">
        {message}
      </pre>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={handleCopy} variant="outline">
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          {copied ? 'Copied' : 'Copy message'}
        </Button>
        <a href={waLink} target="_blank" rel="noopener noreferrer" className="inline-flex">
          <Button type="button" variant="outline">
            <ExternalLink className="size-4" />
            Open in WhatsApp
          </Button>
        </a>
      </div>
    </div>
  )
}
