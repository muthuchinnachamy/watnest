"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import type { BusinessRole } from "@/lib/business/roles";

/**
 * The current user's role on their own business (owner | staff).
 * business_users' RLS lets a member read their own row, so this is a
 * direct client-side query — no API route needed. `null` while
 * loading or if the user isn't a business member yet (e.g. a platform
 * admin with no business of their own).
 */
export function useBusinessRole(): { role: BusinessRole | null; businessId: string | null; loading: boolean } {
  const { user } = useAuth();
  const [role, setRole] = useState<BusinessRole | null>(null);
  const [businessId, setBusinessId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const { data } = await supabase
        .from("business_users")
        .select("business_id, role")
        .eq("user_id", user.id)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (cancelled) return;
      setRole((data?.role as BusinessRole | undefined) ?? null);
      setBusinessId((data?.business_id as string | undefined) ?? null);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  // No user → nothing to load; report that via the returned value
  // rather than a setState call made synchronously inside the effect.
  return { role, businessId, loading: user ? loading : false };
}
