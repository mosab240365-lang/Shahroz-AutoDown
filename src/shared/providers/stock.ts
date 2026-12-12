import { getJson, qs } from '../http';
import type { Candidate } from '../types';
import type { MediaProvider } from './types';
import { makeRights } from './rights';

/** Pexels API (https://www.pexels.com/api/documentation/) — requires a free API key. */
export const pexelsProvider: MediaProvider = {
  id: 'pexels',
  name: 'Pexels',
  kinds: ['image', 'video'],
  keyless: false,
  archival: false,
  homepage: 'https://www.pexels.com',
  rightsSummary: 'Pexels License: free commercial use, attribution appreciated, no resale of unaltered copies.',
  available: (ctx) => !!ctx.keys.pexels,
  async search(req, ctx) {
    const headers = { Authorization: ctx.keys.pexels! };
    if (req.kind === 'image') {
      const data = await getJson(`https://api.pexels.com/v1/search?${qs({ query: req.query, per_page: Math.min(30, req.limit) })}`, { headers, signal: req.signal, cacheKey: `pexels:img:${req.query}:${req.limit}` });
      return (data.photos ?? []).map(
        (p: any): Candidate => ({
          id: `pexels:${p.id}`,
          provider: 'pexels',
          assetId: String(p.id),
          kind: 'image',
          title: p.alt || `Pexels photo ${p.id}`,
          description: p.alt ?? '',
          tags: [],
          creator: p.photographer ?? '',
          sourcePageUrl: p.url,
          thumbnailUrl: p.src?.medium,
          mediaUrl: req.targetWidth >= 3000 ? p.src?.original : p.src?.large2x ?? p.src?.original,
          mime: 'image/jpeg',
          width: p.width,
          height: p.height,
          rights: makeRights({ status: 'stock_license', license: 'Pexels License', licenseUrl: 'https://www.pexels.com/license/', commercialUse: 'yes', modification: 'yes', attributionRequired: false }, p.photographer ?? '', p.alt ?? 'Photo', p.url),
          credibility: 0.55,
          query: req.query,
          pass: req.pass,
        }),
      );
    }
    const data = await getJson(`https://api.pexels.com/videos/search?${qs({ query: req.query, per_page: Math.min(30, req.limit) })}`, { headers, signal: req.signal, cacheKey: `pexels:vid:${req.query}:${req.limit}` });
    return (data.videos ?? []).map((v: any): Candidate => {
      const files = (v.video_files ?? []).filter((f: any) => f.file_type === 'video/mp4');
      files.sort((a: any, b: any) => Math.abs((a.width ?? 0) - req.targetWidth) - Math.abs((b.width ?? 0) - req.targetWidth));
      const f = files[0];
      return {
        id: `pexels:v${v.id}`,
        provider: 'pexels',
        assetId: `v${v.id}`,
        kind: 'video',
        title: (v.url ?? '').split('/').filter(Boolean).pop()?.replace(/-\d+$/, '').replace(/-/g, ' ') ?? `Pexels video ${v.id}`,
        description: '',
        tags: [],
        creator: v.user?.name ?? '',
        sourcePageUrl: v.url,
        thumbnailUrl: v.image,
        mediaUrl: f?.link,
        mime: 'video/mp4',
        width: f?.width ?? v.width,
        height: f?.height ?? v.height,
        durationSec: v.duration,
        rights: makeRights({ status: 'stock_license', license: 'Pexels License', licenseUrl: 'https://www.pexels.com/license/', commercialUse: 'yes', modification: 'yes', attributionRequired: false }, v.user?.name ?? '', 'Video', v.url),
        credibility: 0.55,
        query: req.query,
        pass: req.pass,
      };
    });
  },
  async resolve(c) {
    if (!c.mediaUrl) throw new Error('No downloadable rendition.');
    return { url: c.mediaUrl, mime: c.mime, width: c.width, height: c.height, durationSec: c.durationSec };
  },
};

/** Pixabay API (https://pixabay.com/api/docs/) — requires a free API key. */
export const pixabayProvider: MediaProvider = {
  id: 'pixabay',
  name: 'Pixabay',
  kinds: ['image', 'video'],
  keyless: false,
  archival: false,
  homepage: 'https://pixabay.com',
  rightsSummary: 'Pixabay Content License: free commercial use, no attribution required, restrictions on standalone resale.',
  available: (ctx) => !!ctx.keys.pixabay,
  async search(req, ctx) {
    const key = ctx.keys.pixabay!;
    if (req.kind === 'image') {
      const data = await getJson(`https://pixabay.com/api/?${qs({ key, q: req.query.slice(0, 100), image_type: 'photo', per_page: Math.max(3, Math.min(50, req.limit)), safesearch: true })}`, { signal: req.signal, cacheKey: `pixabay:img:${req.query}:${req.limit}` });
      return (data.hits ?? []).map(
        (h: any): Candidate => ({
          id: `pixabay:${h.id}`,
          provider: 'pixabay',
          assetId: String(h.id),
          kind: 'image',
          title: h.tags ?? `Pixabay image ${h.id}`,
          description: '',
          tags: String(h.tags ?? '').split(',').map((s: string) => s.trim()),
          creator: h.user ?? '',
          sourcePageUrl: h.pageURL,
          thumbnailUrl: h.previewURL ?? h.webformatURL,
          mediaUrl: h.largeImageURL,
          mime: 'image/jpeg',
          width: h.imageWidth,
          height: h.imageHeight,
          rights: makeRights({ status: 'stock_license', license: 'Pixabay Content License', licenseUrl: 'https://pixabay.com/service/license-summary/', commercialUse: 'yes', modification: 'yes', attributionRequired: false }, h.user ?? '', h.tags ?? 'Image', h.pageURL),
          credibility: 0.5,
          query: req.query,
          pass: req.pass,
        }),
      );
    }
    const data = await getJson(`https://pixabay.com/api/videos/?${qs({ key, q: req.query.slice(0, 100), per_page: Math.max(3, Math.min(50, req.limit)), safesearch: true })}`, { signal: req.signal, cacheKey: `pixabay:vid:${req.query}:${req.limit}` });
    return (data.hits ?? []).map((h: any): Candidate => {
      const v = req.targetWidth >= 3000 ? h.videos?.large ?? h.videos?.medium : h.videos?.medium?.width >= 1280 ? h.videos.medium : h.videos?.large ?? h.videos?.medium;
      return {
        id: `pixabay:v${h.id}`,
        provider: 'pixabay',
        assetId: `v${h.id}`,
        kind: 'video',
        title: h.tags ?? `Pixabay video ${h.id}`,
        description: '',
        tags: String(h.tags ?? '').split(',').map((s: string) => s.trim()),
        creator: h.user ?? '',
        sourcePageUrl: h.pageURL,
        thumbnailUrl: v?.thumbnail ?? h.videos?.tiny?.thumbnail ?? '',
        mediaUrl: v?.url,
        mime: 'video/mp4',
        width: v?.width,
        height: v?.height,
        durationSec: h.duration,
        fileSize: v?.size,
        rights: makeRights({ status: 'stock_license', license: 'Pixabay Content License', licenseUrl: 'https://pixabay.com/service/license-summary/', commercialUse: 'yes', modification: 'yes', attributionRequired: false }, h.user ?? '', h.tags ?? 'Video', h.pageURL),
        credibility: 0.5,
        query: req.query,
        pass: req.pass,
      };
    });
  },
  async resolve(c) {
    if (!c.mediaUrl) throw new Error('No downloadable rendition.');
    return { url: c.mediaUrl, mime: c.mime, width: c.width, height: c.height, durationSec: c.durationSec, bytes: c.fileSize };
  },
};
