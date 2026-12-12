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
  const mainTopic = topicFromTitle(title);
  const entities = extractEntities(stream, title);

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
  e.matchConfidence = hit.confidence;
  const extra = [hit.label, ...hit.aliases].filter((a) => a && normalizeKey(a) !== e.key && a.length < 60);
  e.aliases = Array.from(new Set([...e.aliases, ...extra])).slice(0, 6);
}
