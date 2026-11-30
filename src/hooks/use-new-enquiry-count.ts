"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

/**
 * Count of product_enquiries with status='new' — the sidebar badge on
 * the Enquiries nav entry (DEMO_CATALOG_FLOW.md section 4). RLS scopes
 * this to the signed-in user's own business automatically.
 */
export function useNewEnquiryCount(): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    async function refresh() {
      const { count: n } = await supabase
        .from("product_enquiries")
        .select("id", { count: "exact", head: true })
        .eq("status", "new");
      if (!cancelled) setCount(n ?? 0);
    }

    refresh();

    const channel = supabase
      .channel("new-enquiry-count")
      .on("postgres_changes", { event: "*", schema: "public", table: "product_enquiries" }, () => refresh())
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, []);

  return count;
}
