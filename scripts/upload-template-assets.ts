/**
 * Uploads scripts/assets/shopping.jpeg to the Supabase Storage
 * "public-assets" bucket (migration 021) at templates/shopping.jpeg —
 * the sample header image src/app/api/whatsapp/templates/create-standard/route.ts
 * fetches by public URL for the Settings → Templates "Create standard
 * templates" button. Reading it off disk at request time (the
 * pre-M1-6 approach) isn't reliable on Vercel: that path is outside
 * public/ and outside any static import, so serverless file tracing
 * isn't guaranteed to bundle it.
 *
 * Run from inside scripts/ (needs this repo's node_modules):
 *   npx tsx scripts/upload-template-assets.ts
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { loadEnvLocal } from './lib/meta-client'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const STORAGE_PATH = 'templates/shopping.jpeg'

async function main() {
  loadEnvLocal()

  const localPath = resolve(REPO_ROOT, 'scripts', 'assets', 'shopping.jpeg')
  if (!existsSync(localPath)) {
    console.error(`✗ File not found: ${localPath}`)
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
  const buffer = readFileSync(localPath)

  const { error } = await db.storage.from('public-assets').upload(STORAGE_PATH, buffer, {
    contentType: 'image/jpeg',
    upsert: true,
  })

  if (error) {
    console.error('✗ Upload failed:', error.message)
    process.exitCode = 1
    return
  }

  console.log(`✓ Uploaded ${localPath} -> public-assets/${STORAGE_PATH}`)
  console.log(`  Public URL: ${url}/storage/v1/object/public/public-assets/${STORAGE_PATH}`)
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
