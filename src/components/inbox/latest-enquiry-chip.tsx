"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { ShoppingBag } from "lucide-react";

interface LatestEnquiry {
  action: string;
  language: "en" | "ta";
  product: { name_en: string; name_ta: string } | null;
}

/**
 * Small chip in the inbox conversation header showing this contact's
 * most recent product_enquiries row (DEMO_CATALOG_FLOW.md section 4
 * — "the latest enquiry product as a chip"). Renders nothing when the
 * contact has no catalog enquiries yet.
 */
export function LatestEnquiryChip({ contactId }: { contactId: string }) {
  const [enquiry, setEnquiry] = useState<LatestEnquiry | null>(null);

  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    supabase
      .from("product_enquiries")
      .select("action, language, product:products(name_en, name_ta)")
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setEnquiry((data as unknown as LatestEnquiry) ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [contactId]);

  if (!enquiry?.product) return null;
  const name = enquiry.language === "ta" ? enquiry.product.name_ta : enquiry.product.name_en;

  return (
    <Badge
      variant="outline"
      className={cn("ml-1 hidden gap-1 border-slate-700 text-[10px] text-slate-300 sm:inline-flex sm:ml-2")}
    >
      <ShoppingBag className="h-3 w-3" />
      {name}
    </Badge>
  );
}
