import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireAction } from '@/lib/business/access'
import { getWhatsAppClient } from '@/lib/whatsapp/account-resolver'
import { createStandardTemplates, TEMPLATE_DEFS } from '@/lib/whatsapp/templates'
import { writeAuditLog } from '@/lib/audit/log'

// Uploaded once via `npx tsx scripts/upload-template-assets.ts` —
// a public Storage URL survives Vercel's serverless file tracing,
// unlike reading scripts/assets/shopping.jpeg off disk at runtime
// (that path isn't under public/ or a static import, so it isn't
// guaranteed to be bundled into the deployed function).
const DEFAULT_IMAGE_URL = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/public-assets/templates/shopping.jpeg`

const createStandardSchema = z.object({
  businessId: z.string().uuid().optional(),
  only: z.array(z.string()).optional(),
})

/**
 * POST /api/whatsapp/templates/create-standard — M1-4 item 2:
 * Settings → Templates "Create standard templates" button. Runs the
 * same creation loop as `npx tsx scripts/create-templates.ts
 * --business <id>` (src/lib/whatsapp/templates.ts), using this
 * business's waba_id/token via account-resolver instead of env vars,
 * and the Storage-hosted sample image (DEFAULT_IMAGE_URL above) since
 * this route doesn't yet accept an uploaded one (M1-4 scope note:
 * "using a sample image uploaded in the form OR the default asset" —
 * only the default-asset path is wired up here; a form upload is
 * follow-up work).
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  const parsed = createStandardSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const caller = await requireAction(supabase, user, 'templates.manage', parsed.data.businessId ?? null)
  if (!caller) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const appId = process.env.META_APP_ID
  if (!appId) {
    return NextResponse.json({ error: 'META_APP_ID is not configured on the server.' }, { status: 500 })
  }

  const db = supabaseAdmin()
  let wabaId: string
  let accessToken: string
  try {
    const client = await getWhatsAppClient(db, { businessId: caller.businessId })
    if (!client.wabaId) {
      return NextResponse.json(
        { error: 'This business has no WABA id yet — connect a number first.' },
        { status: 400 },
      )
    }
    wabaId = client.wabaId
    accessToken = client.token
  } catch {
    return NextResponse.json(
      { error: 'WhatsApp not configured for this business. Connect a number first.' },
      { status: 400 },
    )
  }

  let imageBuffer: Buffer<ArrayBuffer>
  try {
    const imageRes = await fetch(DEFAULT_IMAGE_URL)
    if (!imageRes.ok) throw new Error(`fetch returned ${imageRes.status}`)
    imageBuffer = Buffer.from(await imageRes.arrayBuffer())
  } catch (err) {
    return NextResponse.json(
      {
        error: `Could not load the sample template image from Storage: ${err instanceof Error ? err.message : 'unknown error'}. Run scripts/upload-template-assets.ts once against this project.`,
      },
      { status: 500 },
    )
  }

  const only = parsed.data.only?.filter((name) => TEMPLATE_DEFS.some((d) => d.name === name))
  const results = await createStandardTemplates({
    wabaId,
    accessToken,
    appId,
    imageBuffer,
    only,
  })

  const succeeded = results.filter((r) => !r.result.startsWith('failed')).map((r) => r.name)
  if (succeeded.length > 0) {
    await writeAuditLog(db, {
      actorUserId: caller.userId,
      actorEmail: user.email ?? null,
      actorRole: caller.isPlatformAdmin ? 'platform_admin' : 'owner',
      action: 'template_submitted',
      businessId: caller.businessId,
      targetType: 'message_templates',
      metadata: { names: succeeded },
    })
  }

  return NextResponse.json({
    results,
    success: results.every((r) => !r.result.startsWith('failed')),
  })
}
