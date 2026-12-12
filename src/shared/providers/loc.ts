import { getJson, qs } from '../http';
import type { Candidate } from '../types';
import type { MediaProvider } from './types';
import { makeRights } from './rights';
import { extractYears } from '../nlp/text';

/** Library of Congress JSON API (https://www.loc.gov/apis/json-and-yaml/). */
const BASE = 'https://www.loc.gov';

function bestImage(urls: string[], targetWidth: number): { url: string; w?: number; h?: number } | undefined {
  const parsed = urls
    .map((u) => {
      const w = Number(u.match(/#.*w=(\d+)/)?.[1]);
      const h = Number(u.match(/#.*h=(\d+)/)?.[1]);
      return { url: u.split('#')[0], w: Number.isFinite(w) ? w : undefined, h: Number.isFinite(h) ? h : undefined };
    })
    .filter((x) => /\.jpe?g$/i.test(x.url));
  if (!parsed.length) return undefined;
  parsed.sort((a, b) => (b.w ?? 0) - (a.w ?? 0));
  return parsed.find((p) => (p.w ?? 0) <= Math.max(targetWidth, 1024)) ?? parsed[0];
}

function rightsFromAdvisory(text: string, title: string, url: string) {
  const t = text.trim();
  if (/no known restrictions/i.test(t))
    return makeRights({ status: 'no_known_restrictions', license: 'No known restrictions on publication (Library of Congress)', commercialUse: 'yes', modification: 'yes', notes: t }, '', title, url);
  if (/public domain/i.test(t)) return makeRights({ status: 'public_domain', license: 'Public Domain (Library of Congress)', commercialUse: 'yes', modification: 'yes', notes: t }, '', title, url);
  return makeRights({ status: 'unknown', license: t ? t.slice(0, 120) : 'Rights not stated', notes: t || undefined }, '', title, url);
}

export const locProvider: MediaProvider = {
  id: 'loc',
  name: 'Library of Congress',
  kinds: ['image'],
  keyless: true,
  archival: true,
  homepage: 'https://www.loc.gov/photos/',
  rightsSummary: 'Historical photographs, prints and maps. Only items marked “No known restrictions” or public domain are auto-downloaded.',
  available: () => true,
  async search(req) {
    const url = `${BASE}/photos/?${qs({ q: req.query, fo: 'json', c: Math.min(25, req.limit), at: 'results' })}`;
    const data = await getJson(url, { signal: req.signal, timeoutMs: 40_000 });
    const out: Candidate[] = [];
    for (const r of data.results ?? []) {
      if (r.access_restricted) continue;
      const img = bestImage(r.image_url ?? [], req.targetWidth);
      if (!img) continue;
      const pageUrl = String(r.url ?? r.id ?? '').replace(/^http:/, 'https:');
      const advisory = [r.rights_advisory, r.rights].flat().filter(Boolean).join(' ');
      out.push({
        id: `loc:${pageUrl}`,
        provider: 'loc',
        assetId: pageUrl,
        kind: 'image',
        title: String(r.title ?? '').replace(/^\[|\]$/g, ''),
        description: [r.description].flat().filter(Boolean).join(' ').slice(0, 600),
        tags: [...(r.subject ?? []), ...(r.location ?? [])].slice(0, 20),
        creator: [r.contributor].flat().filter(Boolean).join(', '),
        date: r.date ?? undefined,
        year: extractYears(String(r.date ?? ''))[0],
        sourcePageUrl: pageUrl,
        thumbnailUrl: (r.image_url ?? [])[0]?.split('#')[0] ?? img.url,
        mediaUrl: img.url,
        mime: 'image/jpeg',
        width: img.w,
        height: img.h,
        rights: advisory ? rightsFromAdvisory(advisory, r.title ?? '', pageUrl) : makeRights({ status: 'unknown', license: 'Pending rights check' }, '', r.title ?? '', pageUrl),
        credibility: 0.95,
        query: req.query,
        pass: req.pass,
      });
    }
    return out;
  },
  async verifyRights(c) {
    if (c.rights.status !== 'unknown' || c.rights.license !== 'Pending rights check') return;
    const data = await getJson(`${c.sourcePageUrl.replace(/\/?$/, '/')}?${qs({ fo: 'json', at: 'item' })}`, { timeoutMs: 40_000 });
    const item = data.item ?? {};
    const advisory = [item.rights_advisory, item.rights].flat().filter(Boolean).join(' ');
    c.rights = rightsFromAdvisory(advisory, c.title, c.sourcePageUrl);
    const created = [item.created_published].flat().filter(Boolean).join(' ');
    if (created && !c.date) c.date = created;
  },
  async resolve(c) {
    return { url: c.mediaUrl!, mime: 'image/jpeg', width: c.width, height: c.height };
  },
};
