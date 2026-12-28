import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireAction } from '@/lib/business/access'

function csvCell(value: unknown): string {
  const s = value == null ? '' : String(value)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

const COLUMNS = ['phone', 'name', 'email', 'company', 'opt_in_status', 'created_at'] as const

/**
 * GET /api/contacts/export — RBAC v2's 'contacts.export' (owner or
 * manager only). Streams a CSV of every contact in the caller's
 * business — never only the UI's filtered/paginated view, since this
 * is meant as a full backup/handoff, not a copy of the current table.
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const caller = await requireAction(supabase, user, 'contacts.export')
  if (!caller) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()
  const { data: contacts, error } = await db
    .from('contacts')
    .select(COLUMNS.join(','))
    .eq('business_id', caller.businessId)
    .order('created_at', { ascending: true })
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const lines = [COLUMNS.join(',')]
  for (const row of (contacts ?? []) as unknown as Record<string, unknown>[]) {
    lines.push(COLUMNS.map((c) => csvCell(row[c])).join(','))
  }

  return new NextResponse(lines.join('\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="contacts-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  })
}
