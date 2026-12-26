'use client';

import { CheckCircle2, Circle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export interface OnboardingChecklistItemView {
  key: string;
  label: string;
  done: boolean;
  optional?: boolean;
  note?: string | null;
}

export function OnboardingChecklist({ items }: { items: OnboardingChecklistItemView[] }) {
  return (
    <ul className="space-y-2">
      {items.map((item) => (
        <li key={item.key} className="flex items-center gap-2 text-sm">
          {item.done ? (
            <CheckCircle2 className="size-4 text-primary" />
          ) : (
            <Circle className="size-4 text-slate-600" />
          )}
          <span className={cn(item.done ? 'text-white' : 'text-slate-400')}>{item.label}</span>
          {item.optional && (
            <Badge variant="outline" className="border-slate-700 text-[10px] text-slate-500">
              Optional
            </Badge>
          )}
          {item.note && <span className="text-xs text-slate-500">— {item.note}</span>}
        </li>
      ))}
    </ul>
  );
}
