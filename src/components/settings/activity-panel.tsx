'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';

interface AuditLogEntry {
  id: string;
  action: string;
  actor_role: string | null;
  admin_email: string | null;
  target_type: string | null;
  target_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

const ACTION_LABELS: Record<string, string> = {
  login: 'Signed in',
  member_invited: 'Invited a team member',
  member_removed: 'Removed a team member',
  member_role_changed: "Changed a team member's role",
  broadcast_created: 'Created a broadcast',
  broadcast_sent: 'Broadcast sent',
  broadcast_cancelled: 'Cancelled a broadcast',
  broadcast_failed: 'Broadcast failed to send',
  template_submitted: 'Submitted a template to WhatsApp',
  template_rejected: 'Template rejected by Meta',
  whatsapp_connected: 'Connected a WhatsApp number',
  support_session_started: 'Home Button support started a read-only session',
  support_session_ended: 'Home Button support session ended',
};

/** Settings → Activity (P0 admin/client management Part F item 4) —
 *  last 90 days of this business's own audit_log entries, never the
 *  platform-admin-internal rows (filtered server-side). */
export function ActivityPanel() {
  const [entries, setEntries] = useState<AuditLogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const res = await fetch('/api/business/audit-log');
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error ?? `Request failed: ${res.status}`);
        return;
      }
      const body = await res.json();
      setEntries(body.entries);
    })();
  }, []);

  if (error) return <p className="py-8 text-center text-sm text-red-400">{error}</p>;
  if (!entries) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="size-6 animate-spin text-slate-500" />
      </div>
    );
  }
  if (entries.length === 0) {
    return <p className="py-8 text-center text-sm text-slate-400">No activity in the last 90 days.</p>;
  }

  return (
    <Card>
      <CardContent className="divide-y divide-slate-800 p-0">
        {entries.map((e) => (
          <div key={e.id} className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
            <div>
              <p className="text-slate-200">{ACTION_LABELS[e.action] ?? e.action}</p>
              {e.admin_email && <p className="text-xs text-slate-500">{e.admin_email}</p>}
            </div>
            <span className="shrink-0 text-xs text-slate-500">{new Date(e.created_at).toLocaleString()}</span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
