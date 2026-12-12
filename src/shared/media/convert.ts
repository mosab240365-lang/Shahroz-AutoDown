import { dhashFromRgba } from '../dedupe/hash';
import { sniffFormat, type MediaFormat } from './verify';

/** Browser-only helpers (offscreen document): decode, convert and fingerprint images without a DOM. */

export async function dhashOfBlob(blob: Blob): Promise<string | undefined> {
  try {
    const bmp = await createImageBitmap(blob, { resizeWidth: 9, resizeHeight: 8, resizeQuality: 'medium' });
    const c = new OffscreenCanvas(9, 8);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0, 9, 8);
    bmp.close();
    return dhashFromRgba(ctx.getImageData(0, 0, 9, 8).data);
  } catch {
    return undefined;
  }
}

export interface ConvertedImage {
  blob: Blob;
  format: MediaFormat;
  converted?: string;
  width?: number;
  height?: number;
}

/**
 * Ensures an editor-friendly image: JPEG/PNG pass through untouched (no re-encoding);
 * WebP/GIF/BMP/AVIF are genuinely re-encoded (PNG when transparency exists, otherwise JPEG).
 */
export async function ensureEditorFriendlyImage(blob: Blob): Promise<ConvertedImage> {
  const head = new Uint8Array(await blob.slice(0, 512).arrayBuffer());
  const fmt = sniffFormat(head);
  if (!fmt || fmt.kind !== 'image') throw new Error('Downloaded data is not a recognised image.');
  if (fmt.editorFriendly) {
    const dims = await imageSize(blob);
    return { blob: new Blob([blob], { type: fmt.mime }), format: fmt, ...dims };
  }
  if (fmt.mime === 'image/tiff' || fmt.mime === 'image/heic' || fmt.mime === 'image/svg+xml') {
    throw new Error(`${fmt.ext.toUpperCase()} cannot be decoded in the browser for conversion.`);
  }
  const bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d')!;
  ctx.drawImage(bmp, 0, 0);
  // Transparency check on a sparse sample of pixels
  const sample = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
  let alpha = false;
  const step = Math.max(4, Math.floor(sample.length / 4 / 50000) * 4);
  for (let i = 3; i < sample.length; i += step) if (sample[i] < 250) {
    alpha = true;
    break;
  }
  const outType = alpha ? 'image/png' : 'image/jpeg';
  const out = await c.convertToBlob({ type: outType, quality: 0.93 });
  const width = bmp.width;
  const height = bmp.height;
  bmp.close();
  const outFmt = sniffFormat(new Uint8Array(await out.slice(0, 16).arrayBuffer()))!;
  return { blob: out, format: outFmt, converted: `${fmt.ext}→${outFmt.ext}`, width, height };
}

async function imageSize(blob: Blob): Promise<{ width?: number; height?: number }> {
  try {
    const bmp = await createImageBitmap(blob);
    const r = { width: bmp.width, height: bmp.height };
    bmp.close();
    return r;
  } catch {
    return {};
  }
}
