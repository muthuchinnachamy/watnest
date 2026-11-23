import { describe, it, expect } from 'vitest';
import {
  isAllowedHeaderImageMime,
  needsCompression,
  prepareHeaderImage,
  HeaderImageError,
  MAX_HEADER_IMAGE_BYTES,
} from './image-upload';

describe('isAllowedHeaderImageMime', () => {
  it('allows jpeg and png', () => {
    expect(isAllowedHeaderImageMime('image/jpeg')).toBe(true);
    expect(isAllowedHeaderImageMime('image/png')).toBe(true);
  });

  it('rejects everything else, including other image types', () => {
    expect(isAllowedHeaderImageMime('image/webp')).toBe(false);
    expect(isAllowedHeaderImageMime('image/gif')).toBe(false);
    expect(isAllowedHeaderImageMime('application/pdf')).toBe(false);
    expect(isAllowedHeaderImageMime('')).toBe(false);
  });
});

describe('needsCompression', () => {
  it('is false at and under the 5 MB budget', () => {
    expect(needsCompression(MAX_HEADER_IMAGE_BYTES)).toBe(false);
    expect(needsCompression(MAX_HEADER_IMAGE_BYTES - 1)).toBe(false);
    expect(needsCompression(0)).toBe(false);
  });

  it('is true over the budget', () => {
    expect(needsCompression(MAX_HEADER_IMAGE_BYTES + 1)).toBe(true);
  });
});

describe('prepareHeaderImage', () => {
  it('rejects a disallowed mime type before even checking size', () => {
    const file = new File([new Uint8Array(10)], 'photo.webp', { type: 'image/webp' });
    return expect(prepareHeaderImage(file)).rejects.toThrow(HeaderImageError);
  });

  it('passes an allowed, under-budget file straight through unchanged', async () => {
    const bytes = new Uint8Array(100);
    const file = new File([bytes], 'photo.jpg', { type: 'image/jpeg' });
    const result = await prepareHeaderImage(file);
    expect(result).toBe(file);
  });
});
