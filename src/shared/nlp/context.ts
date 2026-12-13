import type { Entity, GlobalContext, ParseResult } from '../types';
import { buildStream, extractEntities, type NarrationStream } from './entities';
import { classifyNiche, detectTone } from './niche';
import { contentTerms, extractYears, normalizeKey, VISUALLY_EMPTY } from './text';
import { lookupGazetteer } from './gazetteer';
import type { WikidataHit } from '../knowledge/wikidata';
import type { WikiSummary } from '../knowledge/wikipedia';
import { topicFromTitle } from '../knowledge/wikipedia';

export interface KnowledgeResolver {
  resolveEntity(name: string, hint: Entity['kind'], topicText: string): Promise<WikidataHit | undefined>;
  topicSummary(topic: string): Promise<WikiSummary | undefined>;
}

export interface ContextOptions {
  maxLookups: number;
  onProgress?: (msg: string) => void;
  signal?: AbortSignal;
}

/** Builds the project-wide understanding of the script before any media search happens. */
export async function buildGlobalContext(
  title: string,
  parse: Pick<ParseResult, 'segments' | 'preamble'>,
  resolver: KnowledgeResolver | null,
  opts: ContextOptions,
): Promise<{ context: GlobalContext; stream: NarrationStream }> {
  const stream = buildStream(parse.segments);
  const fullText = `${parse.preamble} ${stream.text}`;
  const { niche, scores } = classifyNiche(title, fullText);
  const entities = extractEntities(stream, title);
  const mainTopic = refineTopic(title, topicFromTitle(title), entities, `${parse.preamble} ${stream.text}`);

  // Ensure the title topic exists as an entity (it often names the main subject).
  const topicKey = normalizeKey(mainTopic);
  if (topicKey && !entities.some((e) => e.key === topicKey)) {
    entities.push({ key: topicKey, name: mainTopic, kind: 'unknown', mentions: 2, firstSegment: 0, segments: [], aliases: [] });
  }

  const termFreq = new Map<string, number>();
  for (const t of contentTerms(fullText)) if (!VISUALLY_EMPTY.has(t)) termFreq.set(t, (termFreq.get(t) ?? 0) + 1);
  const keywords = [...termFreq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([t]) => t);
  const topicText = `${title} ${mainTopic} ${keywords.join(' ')}`;

  let topicSummary: string | undefined;
  let topicWikipedia: string | undefined;
  if (resolver) {
    try {
      opts.onProgress?.(`Reading reference knowledge about “${mainTopic}”`);
      const sum = await resolver.topicSummary(mainTopic);
      if (sum) {
        topicSummary = sum.extract;
        topicWikipedia = sum.title;
      }
    } catch {
      /* knowledge source unavailable — continue with local analysis */
    }
    const ranked = entities
      .filter((e) => e.kind !== 'date')
      .sort((a, b) => b.mentions - a.mentions || a.firstSegment - b.firstSegment)
      .slice(0, opts.maxLookups);
    const enrichText = `${topicText} ${topicSummary ?? ''}`;
    for (const e of ranked) {
      if (opts.signal?.aborted) break;
      const gz = lookupGazetteer(e.name);
      if (gz && gz.kind !== 'us_state') continue; // regions: the offline gazetteer is authoritative
      try {
        opts.onProgress?.(`Identifying “${e.name}”`);
        const hit = await resolver.resolveEntity(e.name, e.kind, enrichText);
        if (hit) applyHit(e, hit);
      } catch {
        /* skip entity on lookup failure */
      }
    }
  }

  for (const e of entities) {
    if (!e.coords && (e.kind === 'place' || e.kind === 'unknown')) {
      const g = lookupGazetteer(e.name);
      if (g) {
        e.coords = { lat: g.lat, lon: g.lon };
        e.kind = 'place';
      }
    }
  }

  const years = extractYears(fullText).sort((a, b) => a - b);
  const entityYears = entities.filter((e) => e.year && e.matchConfidence && e.matchConfidence >= 0.6).map((e) => e.year as number);
  const allYears = years.length ? years : entityYears;
  const context: GlobalContext = {
    title,
    mainTopic,
    niche,
    nicheScores: scores,
    tone: detectTone(fullText),
    entities,
    years,
    period: { from: allYears.length ? allYears[0] : null, to: allYears.length ? allYears[allYears.length - 1] : null },
    keywords,
    topicSummary,
    topicWikipedia,
    aiAssisted: false,
  };
  return { context, stream };
}

function applyHit(e: Entity, hit: WikidataHit) {
  // Trust Wikidata's type unless it contradicts a strong local signal.
  if (e.kind === 'unknown' || hit.kind === 'person' || hit.kind === 'place' || hit.kind === 'organization' || hit.kind === 'event') {
    if (!(e.kind === 'person' && hit.kind !== 'person')) e.kind = hit.kind;
  }
  if (e.kind === 'person' && hit.kind !== 'person') return; // wrong type match — ignore
  e.wikidataId = hit.id;
  e.description = hit.description;
  e.wikipediaTitle = hit.enwiki;
  e.imageFile = hit.imageFile;
  e.coords = hit.coords ?? e.coords;
  e.countryId = hit.countryId;
  e.year = hit.year;
  e.deathYear = hit.deathYear;
  e.matchConfidence = hit.confidence;
  const extra = [hit.label, ...hit.aliases].filter((a) => a && normalizeKey(a) !== e.key && a.length < 60);
  e.aliases = Array.from(new Set([...e.aliases, ...extra])).slice(0, 6);
}

const DESCRIPTIVE_START = /^(the|a|an|how|why|what|when|where|who|inside|untold|true|real|rise|fall|story|history)\b/i;

/**
 * Picks the real subject of a title. "How the Brooklyn Bridge Was Built" → "Brooklyn Bridge",
 * "Thurgood Marshall: The Lawyer Who Changed America" → "Thurgood Marshall",
 * "Apollo 11: The First Moon Landing" → "Apollo 11". Candidates are the title's parts and the
 * script's entities named in the title; the one the narration talks about (and the most specific) wins.
 */
export function refineTopic(title: string, fallback: string, entities: Entity[], script: string): string {
  const parts = title
    .split(/\s[|–—-]\s|:\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const cands = new Set<string>([fallback, ...parts.map((p) => topicFromTitle(p))]);
  const tk = ` ${normalizeKey(title)} `;
  for (const e of entities) if (e.key.length > 2 && tk.includes(` ${e.key} `) && e.kind !== 'date') cands.add(e.name);
  const lower = ` ${normalizeKey(script)} `;
  const count = (c: string) => {
    const k = normalizeKey(c);
    if (!k) return 0;
    let n = 0;
    let i = lower.indexOf(` ${k} `);
    while (i >= 0) {
      n++;
      i = lower.indexOf(` ${k} `, i + 1);
    }
    return n;
  };
  const isName = (c: string) => !DESCRIPTIVE_START.test(c) && c.split(/\s+/).length <= 4 && c.split(/\s+/).every((w) => /^[\p{Lu}\d]/u.test(w));
  // "X: Y" titles usually put the subject first and a descriptive subtitle second.
  const head = parts.length > 1 ? parts[0] : undefined;
  let best = fallback;
  let bestScore = -1;
  for (const c of cands) {
    const words = c.split(/\s+/).filter(Boolean).length;
    if (!words || words > 6) continue;
    const n = count(c);
    const headBonus = head && c === head && isName(c) && (words > 1 || /\d/.test(c)) ? 3 : 0;
    const score = (n > 0 ? words * 2 + Math.min(n, 5) * 0.1 : 0) + (isName(c) ? 1 : 0) + headBonus;
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best.replace(/^the\s+/i, '');
}
