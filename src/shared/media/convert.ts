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

export interface ImageQa {
  ok: boolean;
  reason?: string;
  lumaStd?: number;
  whiteRatio?: number;
  darkRatio?: number;
  edgeDensity?: number;
}

/** JPEG must end with an EOI marker and PNG with an IEND chunk; otherwise the file is truncated. */
export function isCompleteFile(tail: Uint8Array, ext: string): boolean {
  if (ext === 'jpg') {
    for (let i = tail.length - 2; i >= 0; i--) if (tail[i] === 0xff && tail[i + 1] === 0xd9) return true;
    return false;
  }
  if (ext === 'png') {
    for (let i = 0; i + 4 <= tail.length; i++) if (tail[i] === 0x49 && tail[i + 1] === 0x45 && tail[i + 2] === 0x4e && tail[i + 3] === 0x44) return true;
    return false;
  }
  return true;
}

/** Pixel statistics of a small downscaled copy; flags broken, blank, black or empty-page images. */
export function pixelQa(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, allowPages: boolean): ImageQa {
  const n = w * h;
  const luma = new Float32Array(n);
  let sum = 0;
  let white = 0;
  let dark = 0;
  for (let i = 0; i < n; i++) {
    const y = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    luma[i] = y;
    sum += y;
    if (y > 235) white++;
    if (y < 18) dark++;
  }
  const mean = sum / n;
  let v = 0;
  for (let i = 0; i < n; i++) v += (luma[i] - mean) ** 2;
  const lumaStd = Math.sqrt(v / n);
  let edges = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w - 1; x++) edges += Math.abs(luma[y * w + x] - luma[y * w + x + 1]);
  const edgeDensity = edges / (h * (w - 1) * 255);
  const whiteRatio = white / n;
  const darkRatio = dark / n;
  const base = { lumaStd, whiteRatio, darkRatio, edgeDensity };
  if (lumaStd < 8) return { ok: false, reason: 'Blank or near-uniform image', ...base };
  if (darkRatio > 0.93) return { ok: false, reason: 'Almost entirely black frame', ...base };
  if (!allowPages && whiteRatio > 0.85 && edgeDensity < 0.05) return { ok: false, reason: 'Mostly empty white page or clip art', ...base };
  return { ok: true, ...base };
}

/**
 * Quality control for a downloaded image: truncated files, files the browser cannot decode,
 * and blank/black/empty frames are rejected. `allowPages` keeps scanned documents and maps.
 */
export async function analyzeImage(blob: Blob, ext: string, allowPages: boolean): Promise<ImageQa> {
  const tail = new Uint8Array(await blob.slice(Math.max(0, blob.size - 64)).arrayBuffer());
  if (!isCompleteFile(tail, ext)) return { ok: false, reason: 'File is truncated or corrupted' };
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(blob, { resizeWidth: 64, resizeHeight: 36, resizeQuality: 'medium' });
  } catch {
    return { ok: false, reason: 'File cannot be decoded (broken image)' };
  }
  const c = new OffscreenCanvas(64, 36);
  const ctx = c.getContext('2d')!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return pixelQa(ctx.getImageData(0, 0, 64, 36).data, 64, 36, allowPages);
}
