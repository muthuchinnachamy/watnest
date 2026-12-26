'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ShieldAlert, Loader2 } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';

interface SupportViewData {
  business: { id: string; name: string; plan: string; status: string; trial_ends_at: string | null };
  whatsapp_account: { phone_number_id: string; display_phone: string | null; display_name: string | null; status: string; quality_rating: string | null } | null;
  conversations: { id: string; last_message_text: string | null; last_message_at: string | null; unread_count: number; contacts: { name: string | null; phone: string } | null }[];
  broadcasts: { id: string; name: string; status: string; total_recipients: number; sent_count: number; failed_count: number; created_at: string }[];
  template_status_counts: Record<string, number>;
  contacts: { id: string; name: string | null; phone: string; opt_in_status: string; created_at: string }[];
  contacts_count: number;
}

interface Message {
  id: string;
  sender_type: string;
  content_type: string;
  content_text: string | null;
  status: string;
  created_at: string;
}

/**
 * Admin "Open as support (read-only)" view (P0 admin/client
 * management Part G item 1) — a purpose-built summary, not the
 * owner's live pages (see src/app/api/admin/support-view's comment
 * for why). The red banner + auto-expiry here are a UX/audit
 * affordance: the actual read-only guarantee comes from this page
 * only ever calling GET admin routes, never a write one.
 */
export default function SupportViewPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const businessId = params.id;

  const [data, setData] = useState<SupportViewData | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [session, setSession] = useState<{ id: string; expires_at: string } | null>(null);
  const [expired, setExpired] = useState(false);
  const [openConversation, setOpenConversation] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[] | null>(null);
  const startedRef = useRef(false);

  useEffect(() => {
    (async () => {
      const res = await fetch(`/api/admin/support-view/${businessId}`);
      if (res.status === 403) return setForbidden(true);
      if (!res.ok) return;
      setData(await res.json());
    })();
  }, [businessId]);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    (async () => {
      const existing = await fetch(`/api/admin/support-sessions?businessId=${businessId}`).then((r) => r.json());
      if (existing.session) {
        setSession(existing.session);
        return;
      }
      const started = await fetch('/api/admin/support-sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ businessId }),
      }).then((r) => r.json());
      if (started.session) setSession(started.session);
    })();
  }, [businessId]);

  useEffect(() => {
    if (!session) return;
    const check = () => setExpired(new Date(session.expires_at) <= new Date());
    check();
    const interval = setInterval(check, 10_000);
    return () => clearInterval(interval);
  }, [session]);

  async function handleEndSession() {
    if (session) await fetch(`/api/admin/support-sessions/${session.id}/end`, { method: 'POST' });
    router.push(`/admin/businesses/${businessId}`);
  }

  async function handleOpenConversation(conversationId: string) {
    setOpenConversation(conversationId);
    setMessages(null);
    const res = await fetch(`/api/admin/support-view/${businessId}/conversations/${conversationId}`);
    if (res.ok) setMessages((await res.json()).messages);
  }

  if (forbidden) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
        <ShieldAlert className="size-8 text-slate-500" />
        <p className="text-sm text-slate-400">Platform admins only.</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="size-6 animate-spin text-slate-400" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <Card className="border-red-500/40 bg-red-500/10">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-red-300">
            <ShieldAlert className="size-5" />
            Support view: read-only — {data.business.name}
            {session && !expired && (
              <span className="font-normal text-red-300/70">
                · expires {new Date(session.expires_at).toLocaleTimeString()}
              </span>
            )}
            {expired && <span className="font-normal text-red-300/70">· session expired</span>}
          </div>
          <Button size="sm" variant="outline" className="border-red-500/40 text-red-300" onClick={handleEndSession}>
            End support session
          </Button>
        </CardContent>
      </Card>

      <Tabs defaultValue="inbox">
        <TabsList className="bg-slate-900 border border-slate-700">
          <TabsTrigger value="inbox">Inbox</TabsTrigger>
          <TabsTrigger value="contacts">Contacts ({data.contacts_count})</TabsTrigger>
          <TabsTrigger value="broadcasts">Broadcasts</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>

        <TabsContent value="inbox" className="space-y-2">
          {data.conversations.length === 0 && <p className="py-8 text-center text-sm text-slate-500">No conversations yet.</p>}
          {data.conversations.map((c) => (
            <div key={c.id}>
              <button
                type="button"
                onClick={() => handleOpenConversation(c.id)}
                className="flex w-full items-center justify-between rounded-lg border border-slate-800 bg-slate-900 p-3 text-left hover:bg-slate-800"
              >
                <div>
                  <p className="text-sm text-white">{c.contacts?.name || c.contacts?.phone || 'Unknown'}</p>
                  <p className="mt-0.5 max-w-md truncate text-xs text-slate-400">{c.last_message_text}</p>
                </div>
                {c.unread_count > 0 && <Badge className="bg-primary/10 text-primary">{c.unread_count}</Badge>}
              </button>
              {openConversation === c.id && (
                <div className="ml-4 mt-1 space-y-1 border-l border-slate-800 pl-4">
                  {messages === null ? (
                    <Loader2 className="size-4 animate-spin text-slate-400" />
                  ) : (
                    messages.map((m) => (
                      <p key={m.id} className="text-xs text-slate-400">
                        <span className="text-slate-500">{m.sender_type}:</span>{' '}
                        {m.content_type === 'text' ? m.content_text : `[${m.content_type}]`}
                      </p>
                    ))
                  )}
                </div>
              )}
            </div>
          ))}
        </TabsContent>

        <TabsContent value="contacts">
          {data.contacts.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No contacts yet.</p>
          ) : (
            <div className="space-y-1">
              {data.contacts.map((c) => (
                <div key={c.id} className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900 p-3 text-sm">
                  <span className="text-white">{c.name || '—'}</span>
                  <span className="text-slate-400">{c.phone}</span>
                  <Badge variant="outline">{c.opt_in_status}</Badge>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="broadcasts">
          {data.broadcasts.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No broadcasts yet.</p>
          ) : (
            <div className="space-y-1">
              {data.broadcasts.map((b) => (
                <div key={b.id} className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900 p-3 text-sm">
                  <span className="text-white">{b.name}</span>
                  <span className="text-slate-400">
                    {b.sent_count}/{b.total_recipients} sent, {b.failed_count} failed
                  </span>
                  <Badge variant="outline">{b.status}</Badge>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="settings" className="space-y-3">
          <Card className="border-slate-800 bg-slate-900">
            <CardContent className="space-y-2 p-4 text-sm">
              <p className="text-slate-400">
                Plan: <span className="text-white">{data.business.plan}</span> · Status:{' '}
                <span className="text-white">{data.business.status}</span>
              </p>
              {data.whatsapp_account && (
                <p className="text-slate-400">
                  WhatsApp: <span className="text-white">{data.whatsapp_account.display_name}</span> (
                  {data.whatsapp_account.display_phone}) — {data.whatsapp_account.status}
                </p>
              )}
              <p className="text-slate-400">
                Templates:{' '}
                {Object.entries(data.template_status_counts)
                  .map(([status, count]) => `${count} ${status}`)
                  .join(', ') || 'none'}
              </p>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
