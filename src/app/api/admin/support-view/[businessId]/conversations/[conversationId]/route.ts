import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'

/**
 * GET /api/admin/support-view/[businessId]/conversations/[conversationId]
 * — the last 30 messages for one conversation, for the Support view's
 * inbox section. Scoped by business_id (not just conversation id) so
 * an admin can never fetch another business's conversation by guessing
 * an id.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ businessId: string; conversationId: string }> },
) {
  const { businessId, conversationId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !isPlatformAdminEmail(user.email)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()

  const { data: conversation } = await db
    .from('conversations')
    .select('id')
    .eq('id', conversationId)
    .eq('business_id', businessId)
    .maybeSingle()
  if (!conversation) {
    return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
  }

  const { data: messages, error } = await db
    .from('messages')
    .select('id, sender_type, content_type, content_text, status, created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(30)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ messages: (messages ?? []).reverse() })
}
