'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Trash2, Loader2, RefreshCw, Sparkles, Plus } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { useBusinessRole } from '@/hooks/use-business-role';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { TemplateCreateDialog } from '@/components/settings/template-create-dialog';
import type { MessageTemplate } from '@/types';

const categoryColors: Record<string, string> = {
  Marketing: 'bg-purple-600/20 text-purple-400 border-purple-600/30',
  Utility: 'bg-blue-600/20 text-blue-400 border-blue-600/30',
  Authentication: 'bg-amber-600/20 text-amber-400 border-amber-600/30',
};

const statusColors: Record<string, string> = {
  Draft: 'bg-slate-600/20 text-slate-400 border-slate-600/30',
  Pending: 'bg-yellow-600/20 text-yellow-400 border-yellow-600/30',
  Pending_deletion: 'bg-yellow-600/20 text-yellow-400 border-yellow-600/30',
  Approved: 'bg-primary/20 text-primary border-primary/30',
  Rejected: 'bg-red-600/20 text-red-400 border-red-600/30',
  Disabled: 'bg-red-600/20 text-red-400 border-red-600/30',
  Paused: 'bg-orange-600/20 text-orange-400 border-orange-600/30',
};

export function TemplateManager() {
  const supabase = createClient();
  const { user, loading: authLoading } = useAuth();
  const { businessId } = useBusinessRole();

  const [loading, setLoading] = useState(true);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [creatingStandard, setCreatingStandard] = useState(false);

  useEffect(() => {
    if (authLoading) return;
    if (!user || !businessId) {
      setLoading(false);
      return;
    }
    fetchTemplates(businessId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user?.id, businessId]);

  // Template status/quality lands via the WhatsApp webhook
  // (message_template_status_update / _quality_update), not a user
  // action in this tab — no Realtime subscription exists for
  // templates today, so refetching on focus is the cheap way to pick
  // up a Meta-driven approval/rejection without a manual Sync click.
  useEffect(() => {
    if (!user || !businessId) return;
    const onFocus = () => fetchTemplates(businessId);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, businessId]);

  async function fetchTemplates(businessId: string) {
    try {
      setLoading(true);

      const { data, error } = await supabase
        .from('message_templates')
        .select('*')
        .eq('business_id', businessId)
        .order('created_at', { ascending: false });

      if (error) throw error;
      setTemplates(data || []);
    } catch (err) {
      console.error('Failed to fetch templates:', err);
      toast.error('Failed to load templates');
    } finally {
      setLoading(false);
    }
  }

  /**
   * Pull approved templates from Meta and upsert them into the local
   * catalog. After this runs, every local row is guaranteed to match
   * something Meta will actually accept on send — stops users getting
   * stuck on error #132001 "Template name does not exist".
   */
  async function handleSyncFromMeta() {
    if (!user || !businessId) return;
    setSyncing(true);
    try {
      const res = await fetch('/api/whatsapp/templates/sync', {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `Sync failed (HTTP ${res.status})`);
      }
      toast.success(
        `Synced ${data.total} template${data.total === 1 ? '' : 's'} from Meta` +
          (data.inserted || data.updated
            ? ` (${data.inserted} new, ${data.updated} updated)`
            : ''),
      );
      if (Array.isArray(data.errors) && data.errors.length > 0) {
        // Surface per-template failures so users don't trust a green
        // toast that hides silent drift.
        const preview = data.errors.slice(0, 3).map(
          (e: { name: string; language: string; message: string }) =>
            `${e.name} (${e.language})`,
        );
        const suffix =
          data.errors.length > 3 ? `, +${data.errors.length - 3} more` : '';
        toast.error(`Failed to sync: ${preview.join(', ')}${suffix}`);
      }
      if (data.truncated) {
        toast.warning(
          'Hit Meta pagination cap — more templates may exist. Contact support if this persists.',
        );
      }
      await fetchTemplates(businessId);
    } catch (err) {
      console.error('Template sync error:', err);
      toast.error(
        err instanceof Error ? err.message : 'Failed to sync templates',
      );
    } finally {
      setSyncing(false);
    }
  }

  /**
   * M1-4 item 2: creates the four standard templates (offer_image_v2,
   * offer_image_ta_v2, new_arrivals_v2, site_visit_v2) on this
   * business's WABA using the bundled sample image — same creation
   * loop as `npx tsx scripts/create-templates.ts`. Run "Sync from
   * Meta" afterwards to pull the new (PENDING) rows into this list.
   */
  async function handleCreateStandard() {
    if (!user) return;
    setCreatingStandard(true);
    try {
      const res = await fetch('/api/whatsapp/templates/create-standard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `Failed (HTTP ${res.status})`);
      }
      const created = (data.results ?? []).filter((r: { result: string }) => r.result.startsWith('created')).length;
      const skipped = (data.results ?? []).filter((r: { result: string }) => r.result.startsWith('skipped')).length;
      const failed = (data.results ?? []).filter((r: { result: string }) => r.result.startsWith('failed'));
      toast.success(`Created ${created}, skipped ${skipped} standard template(s). Run "Sync from Meta" to see them here.`);
      if (failed.length > 0) {
        toast.error(`Failed: ${failed.map((f: { name: string }) => f.name).join(', ')}`);
      }
    } catch (err) {
      console.error('Create standard templates error:', err);
      toast.error(err instanceof Error ? err.message : 'Failed to create standard templates');
    } finally {
      setCreatingStandard(false);
    }
  }

  async function handleDelete(id: string) {
    try {
      const { error } = await supabase
        .from('message_templates')
        .delete()
        .eq('id', id);

      if (error) throw error;
      toast.success('Template deleted');
      setTemplates((prev) => prev.filter((t) => t.id !== id));
    } catch (err) {
      console.error('Delete error:', err);
      toast.error('Failed to delete template');
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="size-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-4 mt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-white">Message Templates</h2>
          <p className="text-sm text-slate-400">
            Create and manage your WhatsApp message templates. Meta requires
            every template to be approved in the WhatsApp Manager before it can
            be sent — use &quot;Sync from Meta&quot; to pull your approved list.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={handleCreateStandard}
            disabled={creatingStandard}
            className="border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800"
            title="Create offer_image_v2, offer_image_ta_v2, new_arrivals_v2, site_visit_v2 on Meta"
          >
            <Sparkles className={`size-4 ${creatingStandard ? 'animate-pulse' : ''}`} />
            {creatingStandard ? 'Creating…' : 'Create standard templates'}
          </Button>
          <Button
            variant="outline"
            onClick={handleSyncFromMeta}
            disabled={syncing}
            className="border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800"
            title="Pull approved templates from your Meta WhatsApp Business Account"
          >
            <RefreshCw
              className={`size-4 ${syncing ? 'animate-spin' : ''}`}
            />
            {syncing ? 'Syncing…' : 'Sync from Meta'}
          </Button>
          <Button
            onClick={() => setDialogOpen(true)}
            className="bg-primary hover:bg-primary/90 text-primary-foreground"
          >
            <Plus className="size-4" />
            New Template
          </Button>
        </div>
      </div>

      {templates.length === 0 ? (
        <Card className="bg-slate-900 border-slate-700 ring-0 ring-transparent">
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <p className="text-slate-400 text-sm">No templates yet.</p>
            <p className="text-slate-500 text-xs mt-1">Create your first message template to get started.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3">
          {templates.map((template) => (
            <Card key={template.id} className="bg-slate-900 border-slate-700 ring-0 ring-transparent">
              <CardContent className="flex items-start justify-between pt-4">
                <div className="space-y-2 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-medium text-white">{template.name}</h3>
                    <Badge
                      className={`text-xs border ${categoryColors[template.category] || ''}`}
                    >
                      {template.category}
                    </Badge>
                    <Badge
                      className={`text-xs border ${statusColors[template.status || 'Draft'] || ''}`}
                    >
                      {template.status || 'Draft'}
                    </Badge>
                    {template.language && (
                      <span className="text-xs text-slate-500 uppercase">{template.language}</span>
                    )}
                  </div>
                  <p className="text-sm text-slate-400 line-clamp-2">{template.body_text}</p>
                  {template.footer_text && (
                    <p className="text-xs text-slate-500 italic">{template.footer_text}</p>
                  )}
                  {template.status === 'Rejected' && template.rejection_reason && (
                    <p className="text-xs text-red-400">Rejected: {template.rejection_reason}</p>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => handleDelete(template.id)}
                  className="size-10 shrink-0 text-slate-400 hover:bg-red-950/30 hover:text-red-400 sm:size-8 ml-2"
                >
                  <Trash2 className="size-4" />
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {user && (
        <TemplateCreateDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          userId={user.id}
          businessId={businessId}
          onCreated={() => fetchTemplates(user.id)}
        />
      )}
    </div>
  );
}
