import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireAction } from '@/lib/business/access'
import { normalizeToE164IN } from '@/lib/whatsapp/phone-utils'

const rowSchema = z.object({
  phone: z.string().trim().min(1),
  name: z.string().trim().optional(),
  email: z.string().trim().optional(),
  company: z.string().trim().optional(),
})

// A CSV this large belongs in a background job, not one request —
// matches the import modal's own practical ceiling, not a plan limit
// (the contacts-count cap itself is enforced by the DB trigger on
// INSERT, migration 052).
const importSchema = z.object({ rows: z.array(rowSchema).min(1).max(5000) })

/**
 * POST /api/contacts/import — RBAC v2's 'contacts.import' (owner or
 * manager only; staff get 'contacts.write' but not bulk import).
 * Replaces import-modal.tsx's direct client insert so the role check
 * is enforced server-side, not only by hiding the button.
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const caller = await requireAction(supabase, user, 'contacts.import')
  if (!caller) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const parsed = importSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }

  const db = supabaseAdmin()

  const { data: existingContacts } = await db
    .from('contacts')
    .select('phone')
    .eq('business_id', caller.businessId)
  const existingKeys = new Set<string>()
  for (const row of existingContacts ?? []) {
    const key = normalizeToE164IN(row.phone as string) ?? (row.phone as string).replace(/\D/g, '')
    if (key) existingKeys.add(key)
  }

  let created = 0
  let duplicates = 0
  let invalid = 0
  const seenInFile = new Set<string>()
  const toInsert: {
    user_id: string
    business_id: string
    phone: string
    name: string | null
    email: string | null
    company: string | null
    opt_in_status: 'pending'
    opt_in_source: 'import'
  }[] = []

  for (const row of parsed.data.rows) {
    const normalized = normalizeToE164IN(row.phone)
    if (!normalized) {
      invalid++
      continue
    }
    if (existingKeys.has(normalized) || seenInFile.has(normalized)) {
      duplicates++
      continue
    }
    seenInFile.add(normalized)
    toInsert.push({
      user_id: caller.userId,
      business_id: caller.businessId,
      phone: normalized,
      name: row.name || null,
      email: row.email || null,
      company: row.company || null,
      opt_in_status: 'pending',
      opt_in_source: 'import',
    })
  }

  const CHUNK_SIZE = 50
  for (let i = 0; i < toInsert.length; i += CHUNK_SIZE) {
    const chunk = toInsert.slice(i, i + CHUNK_SIZE)
    const { data, error } = await db.from('contacts').insert(chunk).select('id')
    if (error) {
      // One bad row (e.g. the contacts-limit trigger firing mid-chunk)
      // shouldn't sink the rest — retry individually.
      for (const row of chunk) {
        const { error: singleErr } = await db.from('contacts').insert(row)
        if (singleErr) invalid++
        else created++
      }
    } else {
      created += data?.length ?? chunk.length
    }
  }

  return NextResponse.json({ created, duplicates, invalid })
}
