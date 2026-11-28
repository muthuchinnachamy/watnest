'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, ChevronDown } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

interface BusinessOption {
  id: string;
  name: string;
}

/**
 * Platform-admin-only (M1-2 item 5). Picking a business navigates to
 * its admin detail/impersonate view — there's no business-scoped
 * inbox/contacts to actually switch into yet (those tables are still
 * user_id-scoped, see CLAUDE.md's Phase 1 note), so "switching" means
 * jumping to that business's read-only admin page, not changing what
 * data the rest of the dashboard shows.
 */
export function BusinessSwitcher() {
  const router = useRouter();
  const [businesses, setBusinesses] = useState<BusinessOption[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await fetch('/api/admin/businesses');
      if (cancelled || !res.ok) return;
      const body = await res.json();
      setBusinesses(body.businesses.map((b: { id: string; name: string }) => ({ id: b.id, name: b.name })));
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!businesses) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800">
        <Building2 className="size-3.5" />
        Switch business
        <ChevronDown className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56 bg-slate-900 text-slate-100 ring-slate-700">
        {businesses.length === 0 && <div className="px-2 py-1.5 text-xs text-slate-500">No businesses yet</div>}
        {businesses.map((b) => (
          <DropdownMenuItem
            key={b.id}
            onClick={() => router.push(`/admin/businesses/${b.id}`)}
            className="text-slate-200 focus:bg-slate-800 focus:text-white"
          >
            {b.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
