import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireAction } from '@/lib/business/access'
import { getWhatsAppClient } from '@/lib/whatsapp/account-resolver'
import { createCustomTemplate, normalizeTemplateName, type CustomTemplateInput } from '@/lib/whatsapp/custom-template'
import { writeAuditLog } from '@/lib/audit/log'

/**
 * POST /api/whatsapp/templates/create — Settings → Templates →
 * "New Template" → "Submit to WhatsApp". Unlike the old handleSave
 * (a bare Supabase insert, status='Draft', nothing sent to Meta at
 * all), this is the real thing: it submits the template to Meta via
 * POST /{waba_id}/message_templates (createCustomTemplate), and only
 * writes a local row once Meta has actually accepted it — so a local
 * row is never left looking "created" when Meta never saw it. The
 * draft-saving path (handleSave, a plain local insert) stays as a
 * separate, clearly-labelled secondary action in the UI.
 */

const createTemplateSchema = z.object({
  businessId: z.string().uuid().optional(),
  name: z.string().min(1),
  category: z.enum(['Marketing', 'Utility']),
  language: z.enum(['en', 'ta']),
  headerType: z.enum(['none', 'text', 'image', 'video', 'document']).default('none'),
  headerText: z.string().optional(),
  headerExample: z.string().optional(),
  bodyText: z.string().min(1),
  bodyExamples: z.array(z.string()).default([]),
  footerText: z.string().optional(),
  buttons: z.array(z.string().min(1)).max(3).optional(),
  // data: URL ("data:image/jpeg;base64,...."), only when headerType is
  // 'image'/'video'/'document'.
  headerMediaDataUrl: z.string().optional(),
})

function parseDataUrl(dataUrl: string): { buffer: Buffer<ArrayBuffer>; mimeType: string } | null {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl)
  if (!match) return null
  return { buffer: Buffer.from(match[2], 'base64'), mimeType: match[1] }
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  const parsed = createTemplateSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }
  const input = parsed.data

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const caller = await requireAction(supabase, user, 'templates.manage', input.businessId ?? null)
  if (!caller) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const admin = supabaseAdmin()

  let wabaId: string
  let accessToken: string
  try {
    const client = await getWhatsAppClient(admin, { businessId: caller.businessId })
    if (!client.wabaId) {
      return NextResponse.json({ error: 'This business has no WABA id yet — connect a number first.' }, { status: 400 })
    }
    wabaId = client.wabaId
    accessToken = client.token
  } catch {
    return NextResponse.json(
      { error: 'WhatsApp not configured. Connect your WhatsApp Business account in Settings first.' },
      { status: 400 },
    )
  }

  let headerMediaBuffer: Buffer<ArrayBuffer> | undefined
  let headerMediaMimeType: string | undefined
  if (input.headerType === 'image' || input.headerType === 'video' || input.headerType === 'document') {
    if (!input.headerMediaDataUrl) {
      return NextResponse.json(
        { error: `Header ${input.headerType} is required for a ${input.headerType} header.`, field: 'headerMedia' },
        { status: 400 },
      )
    }
    const parsed = parseDataUrl(input.headerMediaDataUrl)
    if (!parsed) {
      return NextResponse.json({ error: 'Header media upload was malformed.', field: 'headerMedia' }, { status: 400 })
    }
    headerMediaBuffer = parsed.buffer
    headerMediaMimeType = parsed.mimeType
  }

  const name = normalizeTemplateName(input.name)
  const templateInput: CustomTemplateInput = {
    name,
    language: input.language,
    category: input.category.toUpperCase() as 'MARKETING' | 'UTILITY',
    headerType: input.headerType,
    headerText: input.headerText,
    headerExample: input.headerExample,
    bodyText: input.bodyText,
    bodyExamples: input.bodyExamples,
    footerText: input.footerText,
    buttons: input.buttons,
  }

  const result = await createCustomTemplate({
    wabaId,
    accessToken,
    appId: process.env.META_APP_ID,
    input: templateInput,
    headerMediaBuffer,
    headerMediaMimeType,
  })

  if (!result.success) {
    return NextResponse.json(
      { error: result.error, errorUserMsg: result.errorUserMsg, field: result.field },
      { status: 400 },
    )
  }

  const row = {
    user_id: caller.userId,
    business_id: caller.businessId,
    waba_id: wabaId,
    name,
    category: input.category,
    language: input.language,
    header_type: input.headerType === 'none' ? null : input.headerType,
    header_content: input.headerType === 'text' ? input.headerText ?? null : null,
    body_text: input.bodyText,
    footer_text: input.footerText?.trim() || null,
    buttons: input.buttons?.length ? input.buttons.map((text) => ({ type: 'QUICK_REPLY', text })) : null,
    status: 'Pending' as const,
    meta_template_id: result.id ?? null,
  }

  const { data: inserted, error: insertErr } = await admin.from('message_templates').insert(row).select('*').single()
  if (insertErr) {
    return NextResponse.json(
      {
        error: `Template was created on Meta (id=${result.id}) but failed to save locally: ${insertErr.message}. Run "Sync from Meta" to pull it in.`,
      },
      { status: 500 },
    )
  }

  await writeAuditLog(admin, {
    actorUserId: caller.userId,
    actorEmail: user.email ?? null,
    actorRole: caller.isPlatformAdmin ? 'platform_admin' : 'owner',
    action: 'template_submitted',
    businessId: caller.businessId,
    targetType: 'message_templates',
    targetId: (inserted?.id as string | undefined) ?? null,
    metadata: { name, language: input.language },
  })

  return NextResponse.json({ success: true, template: inserted })
}
