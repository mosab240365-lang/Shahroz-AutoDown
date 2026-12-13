import { getJson, qs } from '../http';

const API = 'https://en.wikipedia.org/w/api.php';

export interface WikiSummary {
  title: string;
  description?: string;
  extract: string;
  imageUrl?: string;
  wikibaseItem?: string;
  coords?: { lat: number; lon: number };
}

export async function searchWikipedia(query: string, limit = 3): Promise<{ title: string; snippet: string }[]> {
  const url = `${API}?${qs({ action: 'query', list: 'search', srsearch: query, srlimit: limit, format: 'json', origin: '*' })}`;
  const data = await getJson(url);
  return (data.query?.search ?? []).map((s: any) => ({ title: s.title, snippet: String(s.snippet ?? '').replace(/<[^>]+>/g, '') }));
}

export async function wikipediaSummary(title: string): Promise<WikiSummary | undefined> {
  const url = `${API}?${qs({
    action: 'query',
    prop: 'extracts|pageimages|pageprops|coordinates|description',
    exintro: 1,
    explaintext: 1,
    exsentences: 6,
    piprop: 'original',
    redirects: 1,
    titles: title,
    format: 'json',
    origin: '*',
  })}`;
  const data = await getJson(url);
  const pages = Object.values(data.query?.pages ?? {}) as any[];
  const p = pages[0];
  if (!p || p.missing !== undefined) return undefined;
  return {
    title: p.title,
    description: p.description,
    extract: p.extract ?? '',
    imageUrl: p.original?.source,
    wikibaseItem: p.pageprops?.wikibase_item,
    coords: p.coordinates?.[0] ? { lat: p.coordinates[0].lat, lon: p.coordinates[0].lon } : undefined,
  };
}

const CLICKBAIT =
  /\b(the\s+)?(entire|full|complete|untold|true|real|shocking|insane|crazy|dark|secret|hidden|whole|brief|short)\s+(history|story|truth|rise(\s+and\s+fall)?|origins?|documentary)(\s+of)?(\s+the)?\b|\b(the\s+)?(rise\s+and\s+fall|history|story|origins?|truth)\s+of(\s+the)?\b|\b(explained|full documentary|documentary|in \d+ minutes|what happened( to)?|who (was|were|is|are)|why|how)\b/gi;

/** Reduce a YouTube-style title to its research topic ("The ENTIRE History of the United Blood Nation" → "United Blood Nation"). */
export function topicFromTitle(title: string): string {
  const parts = title.split(/\s[|–—-]\s|:\s+/).map((p) => p.trim()).filter(Boolean);
  const cleaned = parts.map((p) => {
    const stripped = p.replace(CLICKBAIT, ' ').replace(/[?!"“”]/g, ' ').replace(/\s+/g, ' ').trim();
    return { stripped, hadBait: stripped !== p.replace(/[?!"“”]/g, ' ').replace(/\s+/g, ' ').trim() };
  });
  const withBait = cleaned.filter((c) => c.hadBait && c.stripped.length >= 3);
  const pick = (withBait.length ? withBait : cleaned).sort((a, b) => b.stripped.length - a.stripped.length)[0];
  return pick && pick.stripped.length >= 3 ? pick.stripped : title.trim();
}

export interface ArticleMedia {
  file: string; // Commons/enwiki file name without "File:"
  caption?: string;
  lead: boolean;
}

/**
 * Images used in a Wikipedia article, with the article's own captions. These are chosen by
 * Wikipedia editors to illustrate the subject, which makes them strong documentary candidates.
 * Non-free (fair use) files live only on English Wikipedia and are filtered out later because
 * they are not found on Commons.
 */
export async function articleMedia(title: string): Promise<ArticleMedia[]> {
  const url = `https://en.wikipedia.org/api/rest_v1/page/media-list/${encodeURIComponent(title.replace(/ /g, '_'))}?redirect=true`;
  const data = await getJson(url, { ttlMs: 7 * 86400_000 });
  const out: ArticleMedia[] = [];
  for (const it of (data.items ?? []) as any[]) {
    if (it.type !== 'image' || typeof it.title !== 'string') continue;
    const file = it.title.replace(/^File:/, '');
    if (/\.(svg|gif)$/i.test(file)) continue; // icons, flags, diagrams, animations
    if (/(logo|icon|flag|coat[_ ]of[_ ]arms|seal|signature|symbol|map|locator|wiki|commons|question[_ ]book|edit[-_ ]clear|ambox)/i.test(file)) continue;
    out.push({ file, caption: typeof it.caption?.text === 'string' ? it.caption.text.slice(0, 400) : undefined, lead: !!it.leadImage });
  }
  return out.slice(0, 25);
}
