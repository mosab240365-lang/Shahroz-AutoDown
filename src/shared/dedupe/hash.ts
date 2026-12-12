// Duplicate detection: exact (SHA-256) and perceptual (dHash, 64-bit difference hash).

export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const buf = data instanceof Uint8Array ? data : new Uint8Array(data);
  const digest = await crypto.subtle.digest('SHA-256', buf as unknown as ArrayBuffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Difference hash from RGBA pixels of a 9x8 downscaled image.
 * Robust to resizing and recompression; mild crops usually stay within a small Hamming distance.
 */
export function dhashFromRgba(rgba: Uint8ClampedArray | Uint8Array, width = 9, height = 8): string {
  if (width !== 9 || height !== 8) throw new Error('dhash expects a 9x8 image');
  const gray: number[] = [];
  for (let i = 0; i < 72; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    gray.push(0.299 * r + 0.587 * g + 0.114 * b);
  }
  let bits = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += gray[y * 9 + x] > gray[y * 9 + x + 1] ? '1' : '0';
  let hex = '';
  for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex;
}

export function hamming(a: string, b: string): number {
  if (!a || !b || a.length !== b.length) return 64;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) {
      d += x & 1;
      x >>= 1;
    }
  }
  return d;
}

/** Hamming threshold for "near duplicate" under the chosen protection level. */
export function nearDuplicateThreshold(level: 'standard' | 'strict'): number {
  return level === 'strict' ? 12 : 7;
}

/** Normalise media URLs so the same file reached through different sizes/params is detected. */
export function normalizeMediaUrl(u: string): string {
  try {
    const url = new URL(u);
    url.hash = '';
    for (const p of [...url.searchParams.keys()]) if (/^utm_|^w$|^width$|^h$|^height$|^auto$|^fit$|^cs$|^dpr$/.test(p)) url.searchParams.delete(p);
    let path = url.pathname;
    // Wikimedia thumbnails: /thumb/a/ab/File.jpg/1920px-File.jpg → /a/ab/File.jpg
    const m = path.match(/^(.*)\/thumb(\/[0-9a-f]\/[0-9a-f]{2}\/[^/]+)\/[^/]+$/);
    if (m) path = m[1] + m[2];
    // LoC renditions: 3b40581r.jpg / 3b40581v.jpg / 3b40581_150px.jpg → 3b40581
    path = path.replace(/(\/[0-9a-z]+)(?:[rvut]|_\d+px)\.(?:jpe?g|gif|tif)$/i, '$1');
    return `${url.host.replace(/^thumb\./, 'upload.')}${path}`.toLowerCase();
  } catch {
    return u.toLowerCase();
  }
}
