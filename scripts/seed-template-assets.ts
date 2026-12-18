/**
 * Idempotent, multi-file replacement for upload-template-assets.ts:
 * uploads every file in scripts/assets/templates/ to the Supabase
 * Storage "public-assets" bucket (migration 021) at templates/<file>,
 * skipping any file whose remote content already matches (same MD5
 * hash — Supabase Storage's object ETag is the MD5 hex digest for a
 * plain, non-multipart upload, same as S3).
 *
 * Covers audit item: a genuinely fresh prod Supabase project has no
 * seeded template assets at all — "Create standard templates" 500s
 * until this is run once (prior fix only re-uploaded the one JPEG by
 * hand via upload-template-assets.ts, which is now superseded by
 * this script for any future asset).
 *
 * Run post-deploy (see docs/DEPLOY.md):
 *   npx tsx scripts/seed-template-assets.ts
 */
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve, dirname, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { loadEnvLocal } from './lib/meta-client'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const LOCAL_DIR = resolve(REPO_ROOT, 'scripts', 'assets', 'templates')
const STORAGE_PREFIX = 'templates'

const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.mp4': 'video/mp4',
  '.pdf': 'application/pdf',
}

function contentTypeFor(fileName: string): string {
  return CONTENT_TYPE_BY_EXT[extname(fileName).toLowerCase()] ?? 'application/octet-stream'
}

function md5Hex(buffer: Buffer): string {
  return createHash('md5').update(buffer).digest('hex')
}

async function main() {
  loadEnvLocal()

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) {
    console.error('✗ NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set.')
    process.exitCode = 1
    return
  }

  let fileNames: string[]
  try {
    fileNames = readdirSync(LOCAL_DIR).filter((f) => !f.startsWith('.'))
  } catch {
    console.error(`✗ Directory not found: ${LOCAL_DIR}`)
    process.exitCode = 1
    return
  }
  if (fileNames.length === 0) {
    console.log(`Nothing to seed — ${LOCAL_DIR} is empty.`)
    return
  }

  const db = createClient(url, serviceKey)

  const { data: existing, error: listErr } = await db.storage.from('public-assets').list(STORAGE_PREFIX)
  if (listErr) {
    console.error('✗ Failed to list existing objects:', listErr.message)
    process.exitCode = 1
    return
  }
  const existingByName = new Map((existing ?? []).map((obj) => [obj.name, obj]))

  let uploaded = 0
  let skipped = 0
  let failed = 0

  for (const fileName of fileNames) {
    const localPath = resolve(LOCAL_DIR, fileName)
    const buffer = readFileSync(localPath)
    const localHash = md5Hex(buffer)
    const storagePath = `${STORAGE_PREFIX}/${fileName}`

    const existingObj = existingByName.get(fileName)
    const remoteETag = (existingObj?.metadata as { eTag?: string } | undefined)?.eTag?.replace(/"/g, '')
    if (remoteETag && remoteETag === localHash) {
      console.log(`– skipped (unchanged): ${fileName}`)
      skipped++
      continue
    }

    const { error } = await db.storage.from('public-assets').upload(storagePath, buffer, {
      contentType: contentTypeFor(fileName),
      upsert: true,
    })
    if (error) {
      console.error(`✗ Upload failed for ${fileName}:`, error.message)
      failed++
      continue
    }
    console.log(`✓ Uploaded ${fileName} -> public-assets/${storagePath}`)
    uploaded++
  }

  console.log(`\nDone — uploaded ${uploaded}, skipped ${skipped} (unchanged), failed ${failed}.`)
  if (failed > 0) process.exitCode = 1
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
