'use client';

import { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Contact, MessageTemplate } from '@/types';
import { getBusinessIdForUser } from '@/lib/whatsapp/account-resolver';
import {
  resolveBroadcastAudience,
  partitionEligibility,
  resolveFrequencyCappedIds,
  type AudienceConfig,
  type AudiencePartition,
} from '@/lib/broadcasts/audience';

export interface AudiencePartitionCounts {
  eligible: number;
  notOptedIn: number;
  frequencyCapped: number;
  invalid: number;
}

function toCounts(partition: AudiencePartition): AudiencePartitionCounts {
  return {
    eligible: partition.eligible.length,
    notOptedIn: partition.excluded.notOptedIn.length,
    frequencyCapped: partition.excluded.frequencyCapped.length,
    invalid: partition.excluded.invalid.length,
  };
}

/**
 * CSV contacts get a read-only preview here (no upsert) — the real
 * resolveBroadcastAudience() call in use-broadcast-sending.ts is what
 * actually creates missing contacts, at send time. A phone with no
 * existing contact is previewed as a brand-new contact (opt_in_status
 * defaults to 'pending' in the schema), so it shows up as excluded
 * here exactly as it will once actually created.
 */
async function fetchCsvBreakdown(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  businessId: string,
  csvContacts: { phone: string; name?: string }[],
  cap: number,
  enforceConsent: boolean,
): Promise<AudiencePartition> {
  const phones = [...new Set(csvContacts.map((c) => c.phone).filter(Boolean))];
  if (phones.length === 0) {
    return { eligible: [], excluded: { notOptedIn: [], frequencyCapped: [], invalid: [] } };
  }

  const { data: existing } = await supabase
    .from('contacts')
    .select('*')
    .eq('business_id', businessId)
    .in('phone', phones);
  const byPhone = new Map((existing ?? []).map((c) => [c.phone as string, c as Contact]));

  const candidates: Contact[] = phones.map(
    (phone) =>
      byPhone.get(phone) ?? ({
        id: `preview:${phone}`,
        user_id: userId,
        phone,
        opt_in_status: 'pending',
        created_at: '',
        updated_at: '',
      } as Contact),
  );

  if (!enforceConsent) return partitionEligibility(candidates, new Set(), false);

  const optedInIds = candidates.filter((c) => c.opt_in_status === 'yes').map((c) => c.id);
  const frequencyCappedIds = await resolveFrequencyCappedIds(supabase, businessId, optedInIds, cap);
  return partitionEligibility(candidates, frequencyCappedIds, true);
}

function isAudienceConfigured(audience: AudienceConfig): boolean {
  return (
    audience.type === 'all' ||
    (audience.type === 'tags' && !!audience.tagIds?.length) ||
    (audience.type === 'custom_field' && !!audience.customField?.fieldId && !!audience.customField?.value) ||
    (audience.type === 'csv' && !!audience.csvContacts?.length)
  );
}

/**
 * Live "N will receive / N excluded" preview for the broadcast wizard
 * — a UX aid, not the enforcement itself (see resolveBroadcastAudience
 * and the send-time guard in the broadcast API route).
 */
export function useAudienceBreakdown(
  audience: AudienceConfig,
  templateCategory?: MessageTemplate['category'],
) {
  const [breakdown, setBreakdown] = useState<AudiencePartitionCounts | null>(null);
  const [loading, setLoading] = useState(false);

  const enforceConsent = !templateCategory || templateCategory === 'Marketing';

  const fetchBreakdown = useCallback(async () => {
    if (!isAudienceConfigured(audience)) {
      setBreakdown(null);
      return;
    }

    setLoading(true);
    try {
      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const userId = session?.user?.id;
      if (!userId) {
        setBreakdown(null);
        return;
      }
      const businessId = await getBusinessIdForUser(supabase, userId).catch(() => null);
      if (!businessId) {
        setBreakdown(null);
        return;
      }

      const { data: settingsRow } = await supabase
        .from('consent_settings')
        .select('broadcast_frequency_cap')
        .eq('business_id', businessId)
        .maybeSingle();
      const cap = settingsRow?.broadcast_frequency_cap ?? 2;

      const partition =
        audience.type === 'csv'
          ? await fetchCsvBreakdown(supabase, userId, businessId, audience.csvContacts ?? [], cap, enforceConsent)
          : await resolveBroadcastAudience(supabase, userId, businessId, audience, { templateCategory });

      setBreakdown(toCounts(partition));
    } finally {
      setLoading(false);
    }
  }, [audience, templateCategory, enforceConsent]);

  useEffect(() => {
    fetchBreakdown();
  }, [fetchBreakdown]);

  return { breakdown, loading };
}
