'use client';

import { useState } from 'react';
import { Copy, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * P0 admin/client management Part H item 4: the WhatsApp-share
 * message an admin sends the client right after creating their
 * business — not sent by the platform itself (there's no contact for
 * them yet), just copy-pasted by the admin into their own WhatsApp.
 */
export function buildOnboardingShareMessage(args: { businessName: string; ownerName: string; loginUrl: string }): string {
  const { businessName, ownerName, loginUrl } = args
  return `Hi ${ownerName}! 👋 Your Watnest WhatsApp CRM account for ${businessName} is ready.

Login here: ${loginUrl}

Before we connect your WhatsApp number, please keep this ready:
- Your Meta Business app installed for 7+ days
- Two-factor authentication (2FA) turned OFF on your Facebook login (you can turn it back on after)
- The Facebook login you manage your Business account with
- A payment card to add in Meta Business Manager

வணக்கம் ${ownerName}! 👋 ${businessName}-க்கான உங்கள் Watnest WhatsApp CRM கணக்கு தயார்.

இங்கே உள்நுழையவும்: ${loginUrl}

உங்கள் WhatsApp எண்ணை இணைக்கும் முன், இவற்றை தயார் வைத்திருங்கள்:
- உங்கள் Meta Business ஆப் 7+ நாட்களாக நிறுவப்பட்டிருக்க வேண்டும்
- உங்கள் Facebook உள்நுழைவில் இரு-படி சரிபார்ப்பு (2FA) OFF செய்யப்பட்டிருக்க வேண்டும் (பின்னர் மீண்டும் ஆன் செய்யலாம்)
- உங்கள் Business கணக்கை நிர்வகிக்கும் Facebook உள்நுழைவு
- Meta Business Manager-இல் சேர்க்க ஒரு payment card`
}

export function ShareOnboardingMessage({ businessName, ownerName, loginUrl }: { businessName: string; ownerName: string; loginUrl: string }) {
  const [copied, setCopied] = useState(false)
  const message = buildOnboardingShareMessage({ businessName, ownerName, loginUrl })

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
      <Button type="button" onClick={handleCopy} variant="outline">
        {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        {copied ? 'Copied' : 'Copy message'}
      </Button>
    </div>
  )
}
