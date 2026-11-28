import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'
import { getDemoBusinessId } from '@/lib/leads/demo-business'

const patchSchema = z.object({
  stage: z.enum(['new', 'called', 'demo_done', 'trial_started', 'paid', 'lost']).optional(),
  assignee_user_id: z.string().uuid().nullable().optional(),
  next_follow_up_date: z.string().nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  // Set by the "Convert to business" action once the new business
  // exists (M1-2's create-business form, pre-filled from this lead).
  converted_business_id: z.string().uuid().nullable().optional(),
})

async function requireAdmin(): Promise<boolean> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return !!user && isPlatformAdminEmail(user.email)
}

/** PATCH /api/admin/leads/[id] — sales-pipeline edits (stage, assignee,
 *  next follow-up, notes) and the "Convert to business" link-up. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const demoBusinessId = getDemoBusinessId()
  if (!demoBusinessId) {
    return NextResponse.json({ error: 'DEMO_BUSINESS_ID is not configured' }, { status: 500 })
  }

  const { id } = await params
  const body = await request.json().catch(() => null)
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }
  if (Object.keys(parsed.data).length === 0) {
    return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
  }

  const db = supabaseAdmin()
  const { data: lead, error } = await db
    .from('leads')
    .update(parsed.data)
    .eq('id', id)
    .eq('business_id', demoBusinessId)
    .select('*')
    .maybeSingle()
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  if (!lead) {
    return NextResponse.json({ error: 'Lead not found' }, { status: 404 })
  }

  return NextResponse.json({ lead })
}
