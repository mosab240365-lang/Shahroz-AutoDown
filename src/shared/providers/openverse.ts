import { getJson, httpFetch, qs } from '../http';
import type { Candidate } from '../types';
import type { MediaProvider, ProviderContext } from './types';
import { makeRights, rightsFromLicenseCode } from './rights';
import { guessMimeFromUrl } from './wikimedia';
import { extractYears } from '../nlp/text';

const API = 'https://api.openverse.org/v1';
let token: { value: string; exp: number } | null = null;

async function authHeader(ctx: ProviderContext): Promise<Record<string, string>> {
  const { openverseClientId: id, openverseClientSecret: secret } = ctx.keys;
  if (!id || !secret) return {};
  if (!token || token.exp < Date.now() + 60_000) {
    const res = await httpFetch(`${API}/auth_tokens/token/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: qs({ grant_type: 'client_credentials', client_id: id, client_secret: secret }),
    });
    if (!res.ok) return {};
    const j = await res.json();
    token = { value: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  }
  return { Authorization: `Bearer ${token.value}` };
}

export const openverseProvider: MediaProvider = {
  id: 'openverse',
  name: 'Openverse',
  kinds: ['image'],
  keyless: true,
  archival: false,
  homepage: 'https://openverse.org',
  rightsSummary: 'Aggregates CC-licensed and public-domain images (Flickr, museums, Wikimedia…). License per item.',
  available: () => true,
  async search(req, ctx) {
    const url = `${API}/images/?${qs({ q: req.query, page_size: Math.min(20, req.limit), mature: false })}`;
    const data = await getJson(url, { signal: req.signal, headers: await authHeader(ctx), retries: 1 });
    return (data.results ?? []).map((r: any): Candidate => {
      const lic = rightsFromLicenseCode(r.license ?? '', r.license_version ?? '', r.license_url);
      const sourcePageUrl = r.foreign_landing_url ?? r.detail_url;
      const fromMuseum = /smithsonian|met|museum|nasa|nypl|clevelandmuseum|rijks|europeana|brooklyn/i.test(`${r.provider} ${r.source}`);
      return {
        id: `openverse:${r.id}`,
        provider: 'openverse',
        assetId: r.id,
        kind: 'image',
        title: r.title ?? '',
        description: '',
        tags: (r.tags ?? []).map((t: any) => t.name).slice(0, 20),
        creator: r.creator ?? '',
        date: undefined,
        year: extractYears(r.title ?? '')[0],
        sourcePageUrl,
        thumbnailUrl: r.thumbnail ?? r.url,
        mediaUrl: String(r.url ?? '').replace(/^http:/, 'https:'),
        mime: r.filetype ? `image/${r.filetype === 'jpg' ? 'jpeg' : r.filetype}` : guessMimeFromUrl(r.url ?? ''),
        width: r.width ?? undefined,
        height: r.height ?? undefined,
        fileSize: r.filesize ?? undefined,
        rights: makeRights({ ...lic, attributionText: r.attribution ?? undefined, notes: `Via Openverse from ${r.source ?? r.provider}` }, r.creator ?? '', r.title ?? '', sourcePageUrl),
        credibility: fromMuseum ? 0.85 : /wikimedia/i.test(r.source ?? '') ? 0.8 : 0.62,
        query: req.query,
        pass: req.pass,
      };
    });
  },
  async resolve(c) {
    return { url: c.mediaUrl!, mime: c.mime, width: c.width, height: c.height };
  },
};
