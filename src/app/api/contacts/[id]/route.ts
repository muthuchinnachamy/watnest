import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireAction } from '@/lib/business/access'

/**
 * DELETE /api/contacts/[id] — RBAC v2's 'contacts.delete' (owner or
 * manager only; staff get contacts.view/write but not delete).
 * Replaces contacts/page.tsx's direct client `.delete()` so the role
 * check is enforced server-side, not only by hiding the button.
 */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const caller = await requireAction(supabase, user, 'contacts.delete')
  if (!caller) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()
  const { error, count } = await db
    .from('contacts')
    .delete({ count: 'exact' })
    .eq('id', id)
    .eq('business_id', caller.businessId)
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  if (!count) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  return NextResponse.json({ success: true })
}
