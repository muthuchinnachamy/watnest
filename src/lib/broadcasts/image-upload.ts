/**
 * Client-side validation + compression for a broadcast's header
 * image (T7). Runs in the browser, before the file ever reaches
 * Supabase Storage — catches the common "19 MB phone photo" case
 * without a round trip, and keeps the Storage bucket's own 5 MB cap
 * (migration 019) from ever actually rejecting an upload.
 *
 * Split into pure decision logic (isAllowedHeaderImageMime /
 * needsCompression — unit-tested) and the actual canvas work
 * (compressImage / prepareHeaderImage — browser-only, no jsdom/canvas
 * available in this repo's vitest setup, so that part is exercised by
 * hand through the wizard rather than a unit test).
 */

export const ALLOWED_HEADER_IMAGE_MIME = ['image/jpeg', 'image/png'] as const;
export const MAX_HEADER_IMAGE_BYTES = 5 * 1024 * 1024;
/** Longest edge after compression — plenty for a 1.91:1 or square
 *  WhatsApp header image, which is displayed small either way. */
const MAX_EDGE_PX = 1600;

export class HeaderImageError extends Error {}

export function isAllowedHeaderImageMime(mime: string): boolean {
  return (ALLOWED_HEADER_IMAGE_MIME as readonly string[]).includes(mime);
}

export function needsCompression(sizeBytes: number): boolean {
  return sizeBytes > MAX_HEADER_IMAGE_BYTES;
}

/**
 * Re-encodes as JPEG at decreasing quality (and, if still too big,
 * shrinks the longest edge) until it fits the byte budget.
 */
async function compressImage(file: File | Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  let { width, height } = bitmap;
  if (Math.max(width, height) > MAX_EDGE_PX) {
    const scale = MAX_EDGE_PX / Math.max(width, height);
    width = Math.round(width * scale);
    height = Math.round(height * scale);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new HeaderImageError('This browser cannot process images — try a smaller file.');
  }
  ctx.drawImage(bitmap, 0, 0, width, height);

  let quality = 0.85;
  for (let attempt = 0; attempt < 5; attempt++) {
    const blob: Blob | null = await new Promise((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', quality),
    );
    if (blob && blob.size <= MAX_HEADER_IMAGE_BYTES) return blob;
    quality -= 0.15;
  }

  throw new HeaderImageError(
    'This image is too large even after compression — please choose a smaller file.',
  );
}

/**
 * Validates type, then compresses only if actually needed. Throws
 * HeaderImageError with a message safe to show the user directly.
 */
export async function prepareHeaderImage(file: File): Promise<Blob> {
  if (!isAllowedHeaderImageMime(file.type)) {
    throw new HeaderImageError('Only JPEG or PNG images are supported.');
  }
  if (!needsCompression(file.size)) return file;
  return compressImage(file);
}
