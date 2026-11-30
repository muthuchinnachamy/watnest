'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { useBusinessRole } from '@/hooks/use-business-role';
import type { EnquiryAction, EnquiryStatus, ProductEnquiry } from '@/types';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Loader2, MessageCircle } from 'lucide-react';

const STATUSES: readonly EnquiryStatus[] = ['new', 'contacted', 'closed'];

const STATUS_CLASSES: Record<EnquiryStatus, string> = {
  new: 'bg-primary/10 text-primary border-primary/20',
  contacted: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
  closed: 'bg-slate-500/10 text-slate-500 border-slate-500/20',
};

const ACTION_LABELS: Record<EnquiryAction, string> = {
  interested: '❤️ Interested',
  ask_details: 'Ask details',
  visit_shop: 'Visit shop',
  hold: 'Hold for me',
  talk_to_shop: 'Talk to shop',
};

/** Staff see only the last 4 digits — owners see the full number. */
function maskPhone(phone: string, canSeeFull: boolean): string {
  if (canSeeFull || phone.length <= 4) return phone;
  return `${'•'.repeat(phone.length - 4)}${phone.slice(-4)}`;
}

/**
 * Live list of product_enquiries (migration 038) — every customer tap
 * on a catalog product card. Realtime-subscribed so a tap landing
 * from the webhook shows up on the laptop within a second or two —
 * the demo's "wow" moment (DEMO_CATALOG_FLOW.md section 4).
 */
export default function EnquiriesPage() {
  const { role } = useBusinessRole();
  const canSeeFullPhone = role === 'owner';
  const [enquiries, setEnquiries] = useState<ProductEnquiry[]>([]);
  const [conversationByContact, setConversationByContact] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [actionFilter, setActionFilter] = useState<EnquiryAction | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<EnquiryStatus | 'all'>('all');
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();

    async function load() {
      setLoading(true);
      const { data, error } = await supabase
        .from('product_enquiries')
        .select('*, contact:contacts(id, name, phone), product:products(id, name_en, name_ta, image_url)')
        .order('created_at', { ascending: false });
      if (cancelled) return;
      if (error) {
        toast.error(`Failed to load enquiries: ${error.message}`);
        setLoading(false);
        return;
      }
      const rows = (data ?? []) as ProductEnquiry[];
      setEnquiries(rows);

      const contactIds = [...new Set(rows.map((r) => r.contact_id))];
      if (contactIds.length > 0) {
        const { data: conversations } = await supabase
          .from('conversations')
          .select('id, contact_id')
          .in('contact_id', contactIds);
        if (!cancelled) {
          const map = new Map<string, string>();
          for (const c of conversations ?? []) map.set(c.contact_id as string, c.id as string);
          setConversationByContact(map);
        }
      }
      setLoading(false);
    }

    load();

    const channel = supabase
      .channel('product-enquiries-list')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'product_enquiries' }, () => load())
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, []);

  const filtered = useMemo(
    () =>
      enquiries.filter((e) => {
        if (actionFilter !== 'all' && e.action !== actionFilter) return false;
        if (statusFilter !== 'all' && e.status !== statusFilter) return false;
        return true;
      }),
    [enquiries, actionFilter, statusFilter],
  );

  async function handleStatusChange(enquiry: ProductEnquiry, status: EnquiryStatus) {
    setUpdatingId(enquiry.id);
    try {
      const supabase = createClient();
      const { error } = await supabase.from('product_enquiries').update({ status }).eq('id', enquiry.id);
      if (error) {
        toast.error(`Failed to update status: ${error.message}`);
        return;
      }
      setEnquiries((prev) => prev.map((e) => (e.id === enquiry.id ? { ...e, status } : e)));
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Enquiries</h1>
        <p className="mt-1 text-sm text-slate-400">
          Every customer tap on a catalog product — Interested, Ask details, Visit shop, Hold, Talk to shop.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Select value={actionFilter} onValueChange={(v) => setActionFilter(v as EnquiryAction | 'all')}>
          <SelectTrigger className="w-[180px] border-slate-700 bg-slate-800 text-white">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="border-slate-700 bg-slate-800">
            <SelectItem value="all">All actions</SelectItem>
            {(Object.keys(ACTION_LABELS) as EnquiryAction[]).map((a) => (
              <SelectItem key={a} value={a}>
                {ACTION_LABELS[a]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as EnquiryStatus | 'all')}>
          <SelectTrigger className="w-[160px] border-slate-700 bg-slate-800 text-white">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="border-slate-700 bg-slate-800">
            <SelectItem value="all">All statuses</SelectItem>
            {STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {s}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900">
        {loading ? (
          <div className="flex h-32 items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex h-32 items-center justify-center">
            <p className="text-sm text-slate-400">No enquiries match this filter.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-slate-800 hover:bg-transparent">
                  <TableHead className="text-slate-400">Time</TableHead>
                  <TableHead className="text-slate-400">Customer</TableHead>
                  <TableHead className="text-slate-400">Product</TableHead>
                  <TableHead className="text-slate-400">Action</TableHead>
                  <TableHead className="text-slate-400">Lang</TableHead>
                  <TableHead className="text-slate-400">Status</TableHead>
                  <TableHead className="text-slate-400" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((e) => {
                  const conversationId = conversationByContact.get(e.contact_id);
                  const productName = e.product ? (e.language === 'ta' ? e.product.name_ta : e.product.name_en) : '-';
                  return (
                    <TableRow key={e.id} className="border-slate-800">
                      <TableCell className="text-slate-400">{new Date(e.created_at).toLocaleString()}</TableCell>
                      <TableCell className="font-medium text-white">
                        <div>{e.contact?.name || 'Unknown'}</div>
                        <div className="text-xs text-slate-500">
                          {e.contact ? maskPhone(e.contact.phone, canSeeFullPhone) : '-'}
                        </div>
                      </TableCell>
                      <TableCell className="text-slate-300">
                        <div className="flex items-center gap-2">
                          {e.product?.image_url && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={e.product.image_url} alt={productName} className="h-8 w-8 rounded object-cover" />
                          )}
                          <span>{productName}</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-slate-300">{ACTION_LABELS[e.action]}</TableCell>
                      <TableCell className="text-slate-400 uppercase">{e.language}</TableCell>
                      <TableCell>
                        <Select value={e.status} onValueChange={(v) => handleStatusChange(e, v as EnquiryStatus)}>
                          <SelectTrigger
                            disabled={updatingId === e.id}
                            className={`h-7 w-[120px] border text-xs ${STATUS_CLASSES[e.status]}`}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="border-slate-700 bg-slate-800">
                            {STATUSES.map((s) => (
                              <SelectItem key={s} value={s}>
                                {s}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        {conversationId && (
                          <Link
                            href={`/inbox?c=${conversationId}`}
                            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            Open chat
                          </Link>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </div>
  );
}
