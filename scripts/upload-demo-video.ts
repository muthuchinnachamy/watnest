/**
 * Uploads public/demo/watnest-demo.mp4 to the Supabase Storage
 * "public-assets" bucket (migration 021) at demo/watnest-demo.mp4 —
 * the fallback link the greeting/demo-video flow sends by `link`
 * when the cached Meta media id is missing/stale and a re-upload to
 * Meta fails.
 *
 * Run from inside scripts/ (needs this repo's node_modules):
 *   npx tsx scripts/upload-demo-video.ts
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { loadEnvLocal } from './lib/meta-client'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const STORAGE_PATH = 'demo/watnest-demo.mp4'

async function main() {
  loadEnvLocal()

  const localPath = resolve(REPO_ROOT, 'public', 'demo', 'watnest-demo.mp4')
  if (!existsSync(localPath)) {
    console.error(`✗ File not found: ${localPath}`)
    console.error('  Place the demo video there first, then re-run this script.')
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
    contentType: 'video/mp4',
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
