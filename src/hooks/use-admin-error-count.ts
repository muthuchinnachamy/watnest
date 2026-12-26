"use client";

import { useEffect, useState } from "react";

/**
 * Count badge on the sidebar's Admin → Errors entry (P0 admin/client
 * management Part E item 4). Goes through /api/admin/errors rather
 * than a direct client+RLS query — admin cross-business reads are a
 * service-role route here (migration 024's convention), not RLS —
 * so this only ever runs for a signed-in platform admin; callers must
 * gate rendering on isPlatformAdmin themselves.
 */
export function useAdminErrorCount(enabled: boolean): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    async function refresh() {
      const res = await fetch("/api/admin/errors?since=" + new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
      if (cancelled || !res.ok) return;
      const body = await res.json();
      setCount(body.count ?? 0);
    }

    refresh();
    const interval = setInterval(refresh, 60_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [enabled]);

  return count;
}
