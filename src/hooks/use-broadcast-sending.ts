'use client';

import { useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { MessageTemplate } from '@/types';
import { getBusinessIdForUser } from '@/lib/whatsapp/account-resolver';
import { resolveBroadcastAudience, type AudienceConfig } from '@/lib/broadcasts/audience';
import type { VariableMapping } from '@/lib/broadcasts/variables';
import type { ButtonActionConfig } from '@/lib/broadcasts/button-actions';

export type { AudienceConfig, CustomFieldFilter, CustomFieldOperator } from '@/lib/broadcasts/audience';
export type { VariableMapping } from '@/lib/broadcasts/variables';
export type { ButtonActionConfig } from '@/lib/broadcasts/button-actions';

interface BroadcastPayload {
  name: string;
  template: MessageTemplate;
  audience: AudienceConfig;
  variables: Record<string, VariableMapping>;
  /** ISO datetime, or null/undefined for "send now". */
  scheduledAt?: string | null;
  /** Supabase Storage public URL for an IMAGE-header template (T7),
   *  uploaded to Meta once server-side — see the create route. */
  headerImageUrl?: string | null;
  /** Quick-reply button config (T8), or null/undefined for no button. */
  buttonAction?: ButtonActionConfig | null;
}

interface UseBroadcastSendingReturn {
  createAndSendBroadcast: (payload: BroadcastPayload) => Promise<string>;
  isProcessing: boolean;
}

/**
 * T6: this used to resolve the audience, insert every
 * broadcast_recipients row, AND drive the actual Meta send itself —
 * a client-side for-loop of batched fetches with a 1s sleep between
 * batches, which stalled or stopped entirely if the tab closed, and
 * had no real retry/backoff.
 *
 * Sending is now entirely the queued worker's job
 * (src/lib/broadcasts/worker.ts, drained by a scheduled cron hitting
 * POST /api/whatsapp/broadcast/worker). This hook's only remaining
 * job is: resolve who's eligible (still done here, under RLS, purely
 * so the user sees "0 eligible contacts" as a client-side validation
 * error before even creating a broadcast row) and hand that contact
 * list to the create endpoint, which queues everything and returns
 * immediately. Live progress after that comes from a Realtime
 * subscription on the broadcast detail page, not from this hook.
 */
export function useBroadcastSending(): UseBroadcastSendingReturn {
  const [isProcessing, setIsProcessing] = useState(false);

  async function createAndSendBroadcast(payload: BroadcastPayload): Promise<string> {
    setIsProcessing(true);

    try {
      const supabase = createClient();

      const {
        data: { session },
      } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) {
        throw new Error('You are not signed in.');
      }
      const businessId = await getBusinessIdForUser(supabase, user.id);

      const partition = await resolveBroadcastAudience(supabase, user.id, businessId, payload.audience, {
        templateCategory: payload.template.category,
      });
      const contacts = partition.eligible;

      if (contacts.length === 0) {
        throw new Error(
          'No eligible contacts for this audience — everyone matched is pending/opted-out, frequency-capped, or has an invalid phone.',
        );
      }

      const res = await fetch('/api/whatsapp/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: payload.name,
          template_name: payload.template.name,
          template_language: payload.template.language ?? 'en_US',
          template_variables: payload.variables,
          contactIds: contacts.map((c) => c.id),
          scheduled_at: payload.scheduledAt ?? null,
          headerImageUrl: payload.headerImageUrl ?? null,
          buttonAction: payload.buttonAction?.action ?? null,
          offerCodePrefix: payload.buttonAction?.offerCodePrefix ?? null,
          actionValidUntil: payload.buttonAction?.actionValidUntil ?? null,
          actionReplyEn: payload.buttonAction?.actionReplyEn ?? null,
          actionReplyTa: payload.buttonAction?.actionReplyTa ?? null,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create broadcast');
      }

      return data.broadcastId as string;
    } finally {
      setIsProcessing(false);
    }
  }

  return { createAndSendBroadcast, isProcessing };
}
