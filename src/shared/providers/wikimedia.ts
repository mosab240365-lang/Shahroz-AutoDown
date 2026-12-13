import { getJson, qs } from '../http';
import type { Candidate } from '../types';
import type { MediaProvider } from './types';
import { makeRights, rightsFromLicenseCode, stripHtml } from './rights';
import { extractYears } from '../nlp/text';

const API = 'https://commons.wikimedia.org/w/api.php';

/** thumb.wikimedia.org serves the same files as upload.wikimedia.org/…/thumb; normalise and drop tracking params. */
export function normalizeWikimediaUrl(u: string | undefined): string | undefined {
  if (!u) return u;
  try {
    const url = new URL(u);
    if (url.host === 'thumb.wikimedia.org') url.host = 'upload.wikimedia.org';
    for (const p of ['utm_source', 'utm_campaign', 'utm_content', 'utm_medium']) url.searchParams.delete(p);
    return url.toString();
  } catch {
    return u;
  }
}

function meta(ext: any, k: string): string {
  return stripHtml(ext?.[k]?.value ?? '');
}

export function commonsRights(ext: any, title: string, sourceUrl: string) {
  const short = meta(ext, 'LicenseShortName');
  const code = meta(ext, 'License') || short;
  const url = meta(ext, 'LicenseUrl') || undefined;
  const artist = meta(ext, 'Artist');
  const credit = meta(ext, 'Credit');
  let base = rightsFromLicenseCode(code || short, '', url);
  if (base.status === 'unknown' && /public domain|pd-|no restrictions/i.test(`${short} ${meta(ext, 'UsageTerms')}`)) base = rightsFromLicenseCode('pd');
  if (/gfdl/i.test(code) && base.status === 'unknown') base = { ...base, license: 'GFDL', commercialUse: 'yes', modification: 'yes' };
  const nonFree = /nonfree|fair use/i.test(meta(ext, 'Restrictions') + code);
  const restrictions = meta(ext, 'Restrictions');
  return makeRights(
    {
      ...base,
      status: nonFree ? 'unknown' : base.status,
      license: short || base.license,
      notes: [restrictions ? `Restrictions: ${restrictions}` : '', credit ? `Credit: ${credit}` : ''].filter(Boolean).join(' · ') || undefined,
      attributionRequired: meta(ext, 'AttributionRequired') === 'true' || base.attributionRequired,
    },
    artist,
    title,
    sourceUrl,
  );
}

function pageToCandidate(p: any, kind: 'image' | 'video', query: string, pass: Candidate['pass']): Candidate | null {
  const ii = p.imageinfo?.[0] ?? p.videoinfo?.[0];
  if (!ii) return null;
  const mime: string = ii.mime ?? '';
  if (kind === 'image' && !/^image\//.test(mime)) return null;
  if (kind === 'video' && !/^video\/|application\/ogg/.test(mime)) return null;
  const ext = ii.extmetadata ?? {};
  const title = String(p.title ?? '').replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, '');
  const description = meta(ext, 'ImageDescription').slice(0, 600);
  const categories = meta(ext, 'Categories').split('|').filter(Boolean);
  const date = meta(ext, 'DateTimeOriginal') || meta(ext, 'DateTime');
  const sourcePageUrl = ii.descriptionurl ?? `https://commons.wikimedia.org/wiki/${encodeURIComponent(p.title)}`;
  const lat = Number(meta(ext, 'GPSLatitude'));
  const lon = Number(meta(ext, 'GPSLongitude'));
  const md = (ii.metadata ?? []) as { name: string; value: any }[];
  const len = Number(md.find((m) => m.name === 'length' || m.name === 'playtime_seconds')?.value);
  const yearFromDate = extractYears(date)[0];
  return {
    id: `wikimedia:${p.pageid}`,
    provider: 'wikimedia',
    assetId: String(p.pageid),
    kind,
    title,
    description,
    tags: categories.slice(0, 20),
    creator: meta(ext, 'Artist').slice(0, 200),
    date: date || undefined,
    year: yearFromDate,
    sourcePageUrl,
    thumbnailUrl: normalizeWikimediaUrl(ii.thumburl) ?? normalizeWikimediaUrl(ii.url)!,
    mediaUrl: kind === 'image' ? normalizeWikimediaUrl(ii.thumburl ?? ii.url) : normalizeWikimediaUrl(ii.url),
    mime: kind === 'image' ? (ii.thumburl ? guessMimeFromUrl(ii.thumburl) ?? mime : mime) : mime,
    width: ii.thumbwidth ?? ii.width,
    height: ii.thumbheight ?? ii.height,
    durationSec: Number.isFinite(len) && len > 0 ? len : undefined,
    fileSize: ii.size,
    coords: Number.isFinite(lat) && Number.isFinite(lon) && (lat || lon) ? { lat, lon } : undefined,
    drawing: mime === 'image/svg+xml' || undefined,
    rights: commonsRights(ext, title, sourcePageUrl),
    credibility: 0.85,
    query,
    pass,
  };
}

export function guessMimeFromUrl(u: string): string | undefined {
  const path = u.split('?')[0].toLowerCase();
  if (/\.jpe?g$/.test(path)) return 'image/jpeg';
  if (/\.png$/.test(path)) return 'image/png';
  if (/\.webp$/.test(path)) return 'image/webp';
  if (/\.gif$/.test(path)) return 'image/gif';
  if (/\.svg$/.test(path)) return 'image/svg+xml';
  if (/\.tiff?$/.test(path)) return 'image/tiff';
  if (/\.mp4$/.test(path)) return 'video/mp4';
  if (/\.webm$/.test(path)) return 'video/webm';
  if (/\.ogv$/.test(path)) return 'video/ogg';
  return undefined;
}

/** Fetch imageinfo for a known Commons file name (e.g. Wikidata P18 values). */
export async function commonsFileCandidate(fileName: string, targetWidth: number, query: string): Promise<Candidate | null> {
  const url = `${API}?${qs({
    action: 'query',
    format: 'json',
    titles: `File:${fileName}`,
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: targetWidth,
    origin: '*',
  })}`;
  const data = await getJson(url);
  const p = Object.values(data.query?.pages ?? {})[0] as any;
  if (!p || p.missing !== undefined) return null;
  const c = pageToCandidate(p, 'image', query, 'direct');
  if (c) c.credibility = 0.95; // linked from the entity's Wikidata item
  return c;
}

/**
 * Batched imageinfo for known Commons files (e.g. images used in a Wikipedia article).
 * Files that are not on Commons (non-free, enwiki-only) are skipped.
 */
export async function commonsFilesCandidates(files: { file: string; caption?: string; origin: string }[], targetWidth: number, query: string, signal?: AbortSignal): Promise<Candidate[]> {
  const out: Candidate[] = [];
  for (let i = 0; i < files.length; i += 20) {
    const batch = files.slice(i, i + 20);
    const url = `${API}?${qs({
      action: 'query',
      format: 'json',
      titles: batch.map((f) => `File:${f.file}`).join('|'),
      prop: 'imageinfo',
      iiprop: 'url|size|mime|extmetadata',
      iiurlwidth: targetWidth,
      iiextmetadatafilter: 'ImageDescription|Artist|Credit|LicenseShortName|License|LicenseUrl|UsageTerms|AttributionRequired|Restrictions|DateTimeOriginal|DateTime|Categories|GPSLatitude|GPSLongitude',
      origin: '*',
    })}`;
    const data = await getJson(url, { signal });
    const norm = new Map<string, string>(((data.query?.normalized ?? []) as any[]).map((n) => [n.to, n.from]));
    for (const p of Object.values(data.query?.pages ?? {}) as any[]) {
      if (p.missing !== undefined || !p.imageinfo) continue;
      const c = pageToCandidate(p, 'image', query, 'expanded');
      if (!c) continue;
      const requested = (norm.get(p.title) ?? p.title).replace(/^File:/, '');
      const meta = batch.find((f) => f.file.replace(/_/g, ' ') === requested.replace(/_/g, ' ')) ?? batch.find((f) => `File:${f.file.replace(/_/g, ' ')}` === p.title);
      if (meta?.caption) c.description = `${meta.caption} ${c.description}`.slice(0, 900);
      c.origin = meta?.origin ?? 'Wikipedia article';
      c.credibility = 0.92; // chosen by Wikipedia editors to illustrate the subject
      out.push(c);
    }
  }
  return out;
}

export const wikimediaProvider: MediaProvider = {
  id: 'wikimedia',
  name: 'Wikimedia Commons',
  kinds: ['image', 'video'],
  keyless: true,
  archival: true,
  homepage: 'https://commons.wikimedia.org',
  rightsSummary: 'Free licenses (public domain, CC0, CC BY, CC BY-SA). License read per file from extmetadata.',
  available: () => true,
  async search(req) {
    const filetype = req.kind === 'video' ? 'filetype:video' : 'filetype:bitmap|drawing';
    const url = `${API}?${qs({
      action: 'query',
      format: 'json',
      generator: 'search',
      gsrsearch: `${req.query} ${filetype}`,
      gsrnamespace: 6,
      gsrlimit: req.limit,
      prop: 'imageinfo',
      iiprop: req.kind === 'video' ? 'url|size|mime|extmetadata|metadata' : 'url|size|mime|extmetadata',
      iiurlwidth: req.kind === 'video' ? 640 : req.targetWidth,
      iiextmetadatafilter: 'ImageDescription|Artist|Credit|LicenseShortName|License|LicenseUrl|UsageTerms|AttributionRequired|Restrictions|DateTimeOriginal|DateTime|Categories|GPSLatitude|GPSLongitude',
      origin: '*',
    })}`;
    const data = await getJson(url, { signal: req.signal });
    const pages = Object.values(data.query?.pages ?? {}) as any[];
    pages.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    return pages.map((p) => pageToCandidate(p, req.kind, req.query, req.pass)).filter(Boolean) as Candidate[];
  },
  async resolve(c, _ctx, opts) {
    if (c.kind === 'image') {
      // Thumbnails are rendered by Wikimedia as real JPEG/PNG files (SVG/TIFF become PNG/JPEG renders).
      return { url: c.mediaUrl!, mime: c.mime, width: c.width, height: c.height };
    }
    const mime = c.mime ?? guessMimeFromUrl(c.mediaUrl ?? '') ?? '';
    if (!opts.allowWebm && /webm|ogg/.test(mime)) throw new Error('Commons video is WebM/Ogg and WebM downloads are disabled in settings.');
    if (c.fileSize && c.fileSize > opts.maxBytes) throw new Error(`Video larger than the ${Math.round(opts.maxBytes / 1e6)} MB limit.`);
    return { url: c.mediaUrl!, mime, bytes: c.fileSize, durationSec: c.durationSec, width: c.width, height: c.height };
  },
};
