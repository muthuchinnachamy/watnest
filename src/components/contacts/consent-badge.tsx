import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { OptInStatus } from '@/types';

const CONSENT_BADGE_CONFIG: Record<OptInStatus, { label: string; className: string }> = {
  yes: {
    label: 'Opted-in',
    className: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  },
  pending: {
    label: 'Pending',
    className: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  },
  no: {
    label: 'Opted-out',
    className: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
  },
};

interface ConsentBadgeProps {
  status: OptInStatus;
  className?: string;
}

export function ConsentBadge({ status, className }: ConsentBadgeProps) {
  const config = CONSENT_BADGE_CONFIG[status] ?? CONSENT_BADGE_CONFIG.pending;
  return (
    <Badge variant="outline" className={cn(config.className, className)}>
      {config.label}
    </Badge>
  );
}
