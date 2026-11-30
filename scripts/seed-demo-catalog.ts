/**
 * Seeds the demo dress-shop catalog (docs/phase0/DEMO_CATALOG_FLOW.md)
 * for one business: 4 categories + 12 sample products, uploading each
 * product's photo to the `product-images` Storage bucket (migration
 * 038).
 *
 *   npx tsx scripts/seed-demo-catalog.ts --business <id> --images <folder>
 *
 * The images folder must contain one file per catalog `key` below,
 * named "<key>.<ext>" (e.g. saree-1.jpg) — jpg/jpeg/png/webp.
 *
 * Idempotent: categories upsert on (business_id, key); products match
 * on (business_id, name_en) and update in place on a re-run instead
 * of inserting a duplicate.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve, extname, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { loadEnvLocal } from './lib/meta-client'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

interface CategoryDef {
  key: string
  name_en: string
  name_ta: string
  sort_order: number
}

const CATEGORIES: CategoryDef[] = [
  { key: 'new', name_en: 'New Arrivals', name_ta: 'புதிய வரவுகள்', sort_order: 0 },
  { key: 'sarees', name_en: 'Sarees', name_ta: 'புடவைகள்', sort_order: 1 },
  { key: 'kurtis', name_en: 'Kurtis', name_ta: 'குர்த்திகள்', sort_order: 2 },
  { key: 'kids', name_en: 'Kids Wear', name_ta: 'குழந்தைகள் உடை', sort_order: 3 },
]

interface ProductDef {
  key: string
  category: string
  name_en: string
  name_ta: string
  mrp: number
  offer_price: number
}

const PRODUCTS: ProductDef[] = [
  { key: 'saree-1', category: 'sarees', name_en: 'Kanchipuram Silk Saree', name_ta: 'காஞ்சிபுரம் பட்டுப் புடவை', mrp: 4999, offer_price: 3999 },
  { key: 'saree-2', category: 'sarees', name_en: 'Soft Silk Saree', name_ta: 'மென் பட்டுப் புடவை', mrp: 2499, offer_price: 1999 },
  { key: 'saree-3', category: 'sarees', name_en: 'Cotton Saree', name_ta: 'காட்டன் புடவை', mrp: 1199, offer_price: 899 },
  { key: 'kurti-1', category: 'kurtis', name_en: 'Anarkali Kurti', name_ta: 'அனார்கலி குர்த்தி', mrp: 1499, offer_price: 1199 },
  { key: 'kurti-2', category: 'kurtis', name_en: 'Printed Cotton Kurti', name_ta: 'பிரிண்டட் காட்டன் குர்த்தி', mrp: 799, offer_price: 599 },
  { key: 'kurti-3', category: 'kurtis', name_en: 'Party Wear Kurti Set', name_ta: 'பார்ட்டி குர்த்தி செட்', mrp: 1999, offer_price: 1599 },
  { key: 'kids-1', category: 'kids', name_en: 'Girls Pattu Pavadai', name_ta: 'பெண் குழந்தை பட்டுப் பாவாடை', mrp: 1299, offer_price: 999 },
  { key: 'kids-2', category: 'kids', name_en: 'Boys Ethnic Set', name_ta: 'ஆண் குழந்தை எத்னிக் செட்', mrp: 1099, offer_price: 849 },
  { key: 'kids-3', category: 'kids', name_en: 'Kids Party Frock', name_ta: 'குழந்தைகள் பார்ட்டி ஃப்ராக்', mrp: 899, offer_price: 699 },
  { key: 'new-1', category: 'new', name_en: 'Pongal Special Silk Saree', name_ta: 'பொங்கல் ஸ்பெஷல் பட்டுப் புடவை', mrp: 3999, offer_price: 3299 },
  { key: 'new-2', category: 'new', name_en: 'Designer Lehenga', name_ta: 'டிசைனர் லெஹங்கா', mrp: 5999, offer_price: 4999 },
  { key: 'new-3', category: 'new', name_en: 'Linen Co-ord Set', name_ta: 'லினன் கோ-ஆர்ட் செட்', mrp: 1799, offer_price: 1399 },
]

const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp']
const CONTENT_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
}

function parseArgs(argv: string[]): { businessId: string | null; imagesDir: string | null } {
  let businessId: string | null = null
  let imagesDir: string | null = null
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--business') businessId = argv[++i] ?? null
    if (argv[i] === '--images') imagesDir = argv[++i] ?? null
  }
  return { businessId, imagesDir }
}

function findImageFile(imagesDir: string, key: string): string | null {
  for (const ext of IMAGE_EXTENSIONS) {
    const candidate = resolve(imagesDir, `${key}${ext}`)
    if (existsSync(candidate)) return candidate
  }
  return null
}

async function main() {
  loadEnvLocal()

  const { businessId, imagesDir } = parseArgs(process.argv.slice(2))
  if (!businessId || !imagesDir) {
    console.error('Usage: npx tsx scripts/seed-demo-catalog.ts --business <id> --images <folder>')
    process.exitCode = 1
    return
  }

  const imagesAbsDir = resolve(REPO_ROOT, imagesDir)
  if (!existsSync(imagesAbsDir)) {
    console.error(`✗ Images folder not found: ${imagesAbsDir}`)
    process.exitCode = 1
    return
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) {
    console.error('✗ NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set.')
    process.exitCode = 1
    return
  }
  const db = createClient(url, serviceKey)

  const { data: business, error: businessErr } = await db.from('businesses').select('id, name').eq('id', businessId).maybeSingle()
  if (businessErr || !business) {
    console.error(`✗ Business ${businessId} not found: ${businessErr?.message ?? 'no such id'}`)
    process.exitCode = 1
    return
  }
  console.log(`Seeding catalog for "${business.name}" (${businessId})`)

  // 1. Categories — upsert on (business_id, key).
  for (const cat of CATEGORIES) {
    const { error } = await db
      .from('product_categories')
      .upsert(
        { business_id: businessId, key: cat.key, name_en: cat.name_en, name_ta: cat.name_ta, sort_order: cat.sort_order },
        { onConflict: 'business_id,key' },
      )
    if (error) {
      console.error(`✗ Category "${cat.key}" failed: ${error.message}`)
    } else {
      console.log(`✓ Category ${cat.key}`)
    }
  }

  // 2. Products — find-by-name then insert/update, so re-runs don't duplicate.
  let sortOrder = 0
  for (const p of PRODUCTS) {
    const imagePath = findImageFile(imagesAbsDir, p.key)
    let imageUrl: string | null = null

    if (imagePath) {
      const ext = extname(imagePath).toLowerCase()
      const storagePath = `${businessId}/${p.key}${ext}`
      const buffer = readFileSync(imagePath)
      const { error: uploadErr } = await db.storage
        .from('product-images')
        .upload(storagePath, buffer, { contentType: CONTENT_TYPES[ext] ?? 'image/jpeg', upsert: true })
      if (uploadErr) {
        console.error(`✗ Image upload failed for ${p.key}: ${uploadErr.message}`)
      } else {
        imageUrl = `${url}/storage/v1/object/public/product-images/${storagePath}`
      }
    } else {
      console.warn(`⚠ No image found for "${p.key}" in ${imagesAbsDir} — product will have no photo.`)
    }

    const { data: existing } = await db
      .from('products')
      .select('id')
      .eq('business_id', businessId)
      .eq('name_en', p.name_en)
      .maybeSingle()

    const row = {
      business_id: businessId,
      category_key: p.category,
      name_en: p.name_en,
      name_ta: p.name_ta,
      mrp: p.mrp,
      offer_price: p.offer_price,
      colours: 'Multiple',
      is_active: true,
      sort_order: sortOrder++,
      ...(imageUrl ? { image_url: imageUrl } : {}),
    }

    if (existing?.id) {
      const { error } = await db.from('products').update(row).eq('id', existing.id)
      if (error) console.error(`✗ Update failed for ${p.key}: ${error.message}`)
      else console.log(`✓ Updated ${p.key} -> ${p.name_en}`)
    } else {
      const { error } = await db.from('products').insert(row)
      if (error) console.error(`✗ Insert failed for ${p.key}: ${error.message}`)
      else console.log(`✓ Inserted ${p.key} -> ${p.name_en}`)
    }
  }

  console.log('\nDone. Check /enquiries and the catalog menu on WhatsApp.')
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
