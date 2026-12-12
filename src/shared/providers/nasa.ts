import { getJson, qs } from '../http';
import type { Candidate } from '../types';
import type { MediaProvider } from './types';
import { makeRights } from './rights';
import { extractYears } from '../nlp/text';

/** NASA Image and Video Library (https://images.nasa.gov/docs/images.nasa.gov_api_docs.pdf). */
const API = 'https://images-api.nasa.gov';
const SPACE = /\b(nasa|space|rocket|orbit|planet|moon|lunar|mars|jupiter|saturn|venus|mercury|apollo|shuttle|astronaut|satellite|galaxy|nebula|star|stars|telescope|hubble|webb|earth from space|iss|spacecraft|launch|comet|asteroid|solar|eclipse|cosmos|universe)\b/i;

export const nasaProvider: MediaProvider = {
  id: 'nasa',
  name: 'NASA Image and Video Library',
  kinds: ['image', 'video'],
  keyless: true,
  archival: true,
  homepage: 'https://images.nasa.gov',
  rightsSummary: 'NASA media is generally not copyrighted in the US; third-party material and NASA logos are excluded.',
  available: () => true,
  relevant: (q, ctx) => ctx.niche === 'science' || SPACE.test(q),
  async search(req) {
    const url = `${API}/search?${qs({ q: req.query, media_type: req.kind, page_size: Math.min(25, req.limit) })}`;
    const data = await getJson(url, { signal: req.signal });
    return (data.collection?.items ?? []).map((it: any): Candidate => {
      const d = it.data?.[0] ?? {};
      const thumb = (it.links ?? []).find((l: any) => l.render === 'image')?.href ?? '';
      const pageUrl = `https://images.nasa.gov/details/${encodeURIComponent(d.nasa_id)}`;
      const text = `${d.description ?? ''} ${d.photographer ?? ''} ${d.secondary_creator ?? ''}`;
      const thirdParty = /©|copyright|courtesy of (?!nasa)|getty|reuters|associated press|\bap photo/i.test(text);
      return {
        id: `nasa:${d.nasa_id}`,
        provider: 'nasa',
        assetId: d.nasa_id,
        kind: req.kind,
        title: d.title ?? d.nasa_id,
        description: String(d.description ?? '').slice(0, 600),
        tags: (d.keywords ?? []).slice(0, 20),
        creator: d.photographer ?? d.secondary_creator ?? d.center ?? 'NASA',
        date: d.date_created,
        year: extractYears(String(d.date_created ?? ''))[0],
        sourcePageUrl: pageUrl,
        thumbnailUrl: thumb,
        rights: thirdParty
          ? makeRights({ status: 'unknown', license: 'Possible third-party copyright — review', notes: 'Description mentions copyright or a non-NASA source.' }, d.photographer ?? '', d.title ?? '', pageUrl)
          : makeRights(
              { status: 'us_government', license: 'NASA media usage guidelines (US Government work)', commercialUse: 'yes', modification: 'yes', notes: 'Do not imply NASA endorsement; NASA insignia have separate rules.' },
              d.photographer ?? 'NASA',
              d.title ?? '',
              pageUrl,
            ),
        credibility: 0.95,
        query: req.query,
        pass: req.pass,
      };
    });
  },
  async resolve(c, _ctx, opts) {
    const data = await getJson(`${API}/asset/${encodeURIComponent(c.assetId)}`);
    const hrefs: string[] = (data.collection?.items ?? []).map((i: any) => String(i.href).replace(/^http:/, 'https:'));
    const pick = (patterns: RegExp[]) => {
      for (const p of patterns) {
        const h = hrefs.find((x) => p.test(x));
        if (h) return h;
      }
      return undefined;
    };
    if (c.kind === 'image') {
      const url = opts.targetWidth >= 3000 ? pick([/~orig\.jpe?g$/i, /~large\.jpe?g$/i]) : pick([/~large\.jpe?g$/i, /~orig\.jpe?g$/i, /~medium\.jpe?g$/i]);
      if (!url) throw new Error('No JPEG rendition available.');
      return { url, mime: 'image/jpeg' };
    }
    const url = pick([/~large\.mp4$/i, /~orig\.mp4$/i, /~medium\.mp4$/i, /~mobile\.mp4$/i]);
    if (!url) throw new Error('No MP4 rendition available.');
    return { url, mime: 'video/mp4' };
  },
};
