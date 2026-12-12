import { getJson, qs } from '../http';
import type { Candidate } from '../types';
import type { MediaProvider } from './types';
import { makeRights, rightsFromLicenseCode } from './rights';
import { extractYears } from '../nlp/text';

/** Internet Archive advanced search + metadata API (https://archive.org/developers/). */

function parseLength(v: unknown): number | undefined {
  if (v == null) return undefined;
  const s = String(v);
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const parts = s.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return undefined;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

function iaRights(licenseurl: string | undefined, title: string, url: string, collection: string[]) {
  const lu = (licenseurl ?? '').toLowerCase();
  if (lu.includes('publicdomain/zero')) return makeRights({ ...rightsFromLicenseCode('cc0', '', licenseurl) }, '', title, url);
  if (lu.includes('publicdomain')) return makeRights({ ...rightsFromLicenseCode('pdm', '', licenseurl) }, '', title, url);
  const m = lu.match(/licenses\/([a-z-]+)\/(\d\.\d)/);
  if (m) return makeRights({ ...rightsFromLicenseCode(m[1], m[2], licenseurl) }, '', title, url);
  if (collection.includes('prelinger'))
    return makeRights(
      { status: 'unknown', license: 'Prelinger Archives (usage terms vary by film)', notes: 'Prelinger films are mostly public domain but each item must be checked.' },
      '',
      title,
      url,
    );
  return makeRights({ status: 'unknown', license: licenseurl ? licenseurl : 'No license stated' }, '', title, url);
}

export const internetArchiveProvider: MediaProvider = {
  id: 'archive',
  name: 'Internet Archive',
  kinds: ['video'],
  keyless: true,
  archival: true,
  homepage: 'https://archive.org/details/movies',
  rightsSummary: 'Archival films and footage. Auto-download only items whose license URL is public domain or Creative Commons.',
  available: () => true,
  async search(req) {
    const q = `(${req.query.replace(/[():]/g, ' ')}) AND mediatype:(movies) AND -collection:(television OR tvnews OR tvarchive)`;
    const url = `https://archive.org/advancedsearch.php?${qs({
      q,
      rows: Math.min(25, req.limit),
      output: 'json',
      sort: 'downloads desc',
    })}&fl[]=identifier&fl[]=title&fl[]=description&fl[]=licenseurl&fl[]=date&fl[]=year&fl[]=subject&fl[]=creator&fl[]=collection&fl[]=runtime`;
    const data = await getJson(url, { signal: req.signal, timeoutMs: 40_000 });
    return (data.response?.docs ?? []).map((d: any): Candidate => {
      const id = d.identifier;
      const pageUrl = `https://archive.org/details/${id}`;
      const collection = [d.collection].flat().filter(Boolean).map(String);
      const title = [d.title].flat()[0] ?? id;
      return {
        id: `archive:${id}`,
        provider: 'archive',
        assetId: id,
        kind: 'video',
        title: String(title),
        description: [d.description].flat().filter(Boolean).join(' ').replace(/<[^>]+>/g, ' ').slice(0, 600),
        tags: [d.subject].flat().filter(Boolean).map(String).slice(0, 20),
        creator: [d.creator].flat().filter(Boolean).join(', '),
        date: d.date ?? (d.year ? String(d.year) : undefined),
        year: d.year ? Number(d.year) : extractYears(String(d.date ?? ''))[0],
        sourcePageUrl: pageUrl,
        thumbnailUrl: `https://archive.org/services/img/${encodeURIComponent(id)}`,
        durationSec: parseLength(d.runtime),
        rights: iaRights(d.licenseurl, String(title), pageUrl, collection),
        credibility: collection.includes('prelinger') ? 0.85 : 0.72,
        query: req.query,
        pass: req.pass,
      };
    });
  },
  async resolve(c, _ctx, opts) {
    const meta = await getJson(`https://archive.org/metadata/${encodeURIComponent(c.assetId)}`, { timeoutMs: 40_000 });
    const files: any[] = meta.files ?? [];
    const mp4s = files
      .filter((f) => /\.mp4$/i.test(f.name ?? '') && !/thumb/i.test(f.name))
      .map((f) => ({ name: f.name as string, size: Number(f.size), len: parseLength(f.length), w: Number(f.width) || undefined, h: Number(f.height) || undefined, fmt: String(f.format ?? '') }))
      .filter((f) => !Number.isFinite(f.size) || f.size <= opts.maxBytes);
    if (!mp4s.length) throw new Error('No MP4 rendition within the size limit.');
    // Prefer an HD rendition, then the largest that fits.
    mp4s.sort((a, b) => Number(/hd|h\.264/i.test(b.fmt)) - Number(/hd|h\.264/i.test(a.fmt)) || (b.size || 0) - (a.size || 0));
    const f = mp4s[0];
    return {
      url: `https://archive.org/download/${encodeURIComponent(c.assetId)}/${f.name.split('/').map(encodeURIComponent).join('/')}`,
      mime: 'video/mp4',
      bytes: Number.isFinite(f.size) ? f.size : undefined,
      durationSec: f.len ?? c.durationSec,
      width: f.w,
      height: f.h,
    };
  },
};
