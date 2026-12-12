// Identify real media formats from file signatures ("magic bytes"), never from URLs alone.

export interface MediaFormat {
  mime: string;
  ext: string;
  kind: 'image' | 'video';
  editorFriendly: boolean; // JPG / PNG / MP4
}

export function sniffFormat(bytes: Uint8Array): MediaFormat | null {
  const b = bytes;
  const ascii = (o: number, n: number) => String.fromCharCode(...b.slice(o, o + n));
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg', kind: 'image', editorFriendly: true };
  if (b.length >= 8 && b[0] === 0x89 && ascii(1, 3) === 'PNG') return { mime: 'image/png', ext: 'png', kind: 'image', editorFriendly: true };
  if (b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return { mime: 'image/webp', ext: 'webp', kind: 'image', editorFriendly: false };
  if (b.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return { mime: 'image/gif', ext: 'gif', kind: 'image', editorFriendly: false };
  if (b.length >= 4 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 0x2a)))
    return { mime: 'image/tiff', ext: 'tif', kind: 'image', editorFriendly: false };
  if (b.length >= 2 && ascii(0, 2) === 'BM') return { mime: 'image/bmp', ext: 'bmp', kind: 'image', editorFriendly: false };
  if (b.length >= 12 && ascii(4, 4) === 'ftyp') {
    const brand = ascii(8, 4);
    if (/^(avif|avis)/.test(brand)) return { mime: 'image/avif', ext: 'avif', kind: 'image', editorFriendly: false };
    if (/^(heic|heix|mif1|msf1)/.test(brand)) return { mime: 'image/heic', ext: 'heic', kind: 'image', editorFriendly: false };
    if (/^qt/.test(brand)) return { mime: 'video/quicktime', ext: 'mov', kind: 'video', editorFriendly: true };
    return { mime: 'video/mp4', ext: 'mp4', kind: 'video', editorFriendly: true };
  }
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { mime: 'video/webm', ext: 'webm', kind: 'video', editorFriendly: false };
  if (b.length >= 4 && ascii(0, 4) === 'OggS') return { mime: 'video/ogg', ext: 'ogv', kind: 'video', editorFriendly: false };
  const head = ascii(0, Math.min(256, b.length)).trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return { mime: 'image/svg+xml', ext: 'svg', kind: 'image', editorFriendly: false };
  return null;
}

/** Windows-safe file/folder name. */
export function safeName(name: string, max = 80): string {
  let s = name
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(s)) s = `${s}_`;
  if (s.length > max) s = s.slice(0, max).trim().replace(/[. ]+$/g, '');
  return s || 'Untitled Project';
}

export const ROOT_FOLDER = 'Shahroz Visual Hunter';
