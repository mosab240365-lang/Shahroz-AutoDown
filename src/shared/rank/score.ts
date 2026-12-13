import type { Candidate, Entity, GlobalContext, ScoreWeights, Settings, UserPrefs, VisualCategory, VisualConcept } from '../types';
import { containsPhrase, contentTerms, mentionsAsEntity, normalizeKey, stem as stemTerm, uniq } from '../nlp/text';
import { nicheProfile } from '../nlp/niche';
import { isEligible } from '../providers/rights';
import { geoKm, locationCheck, periodCheck, sensitiveCheck, unrelatedPersonCheck, unusableCheck, verifyPerson, type CheckResult } from './checks';
import { isRejectedAsset, isSourceRejected, prefMultiplier } from '../prefs';
import { periodStart, pickCategories } from '../nlp/story';

export const DEFAULT_WEIGHTS: ScoreWeights = {
  semantic: 0.3,
  entity: 0.2,
  historical: 0.15,
  location: 0.1,
  quality: 0.1,
  credibility: 0.1,
  diversity: 0.05,
};

// Metadata suggesting an identifiable private person shown in a criminal/gang context. Such photos are
// never auto-selected for crime topics: appearance or a hand sign is not evidence of gang involvement.
const PRIVATE_PERSON_CRIME =
  /\b(mug ?shots?|booking photo|suspects?|gang members?|gangsters?|gang ?bangers?|arrested (?:man|woman|teen|youth)|thugs?|criminals? posing|inmates? posing|gang signs?|flash(?:ing|in'?|'?n)? (?:gang |their )?signs?|throw(?:ing|in'?)? up (?:gang )?signs?|hand ?signs?|hand gestures?|finger gestures?|posing|selfies?|my (?:friends?|homies?|bro(?:ther)?|cousin|boys?)|me and)\b/i;

export interface ScoreContext {
  context: GlobalContext;
  settings: Settings;
  segmentDuration: number | null;
  recent: Candidate[]; // previous selections, newest last
  usedIds: Set<string>;
  entities: Map<string, Entity>;
  /** Local user preferences (favourite/rejected types and sources, rejected visuals). */
  prefs?: UserPrefs;
  /** Categories of the most recent picks (newest last), for variety. */
  recentCats?: VisualCategory[][];
  /** Candidates the user rejected for this timestamp. */
  excludeIds?: Set<string>;
  /** The timestamp's narration (complete sentences), for checks that depend on what is being said. */
  narration?: string;
}

function targetMinSide(q: Settings['imageQuality']): number {
  return q === '4k' ? 2160 : q === 'fullhd' || q === 'best' ? 1080 : 720;
}

export const MIN_LONG_SIDE = 800;
const NAMED_PERSON_CRIME = /\b(fugitives?|most wanted|wanted (?:by|for|poster)|top ten|accused|defendants?|alleged(?:ly)?|charged with|convicted|sentenced|guilty|verdict|perp walk|arraign\w*)\b/i;
const DOCUMENT_HINT = /\b(indictment|document|page \d|court records?|filing|complaint|report cover)\b/i;

const KNOWN_CACHE = new WeakMap<GlobalContext, Set<string>>();
/** Lower-case words of the script's own entities and topic (used to tell "West Coast Bloods" from "Blue Bloods"). */
function knownWords(ctx: GlobalContext): Set<string> {
  let k = KNOWN_CACHE.get(ctx);
  if (!k) {
    k = new Set();
    for (const e of ctx.entities) for (const n of [e.name, ...e.aliases]) for (const w of n.toLowerCase().split(/[^\p{L}\p{N}'’-]+/u)) if (w) k.add(w);
    for (const w of ctx.mainTopic.toLowerCase().split(/\s+/)) if (w) k.add(w);
    KNOWN_CACHE.set(ctx, k);
  }
  return k;
}

export function candidateText(c: Candidate): string {
  return `${c.title} ${c.description} ${c.tags.join(' ')}`;
}

export function scoreCandidate(c: Candidate, concept: VisualConcept, sc: ScoreContext): Candidate {
  const s = sc.settings;
  const text = candidateText(c);
  const out: Candidate = { ...c };
  const reject = (reason: string) => {
    out.score = 0;
    out.rejectReason = reason;
    out.eligible = false;
    return out;
  };

  if (sc.usedIds.has(c.id)) return reject('Already used for another timestamp');
  if (sc.excludeIds?.has(c.id)) return reject('You rejected this visual for this timestamp');
  if (isRejectedAsset(sc.prefs, c)) return reject('You rejected this visual before');
  if (isSourceRejected(sc.prefs, c.provider)) return reject(`You turned off ${c.provider} as a source`);
  // Editorial checks: every hard failure rejects; soft findings scale the score.
  const factors: number[] = [];
  const notes: string[] = [];
  const apply = (r: CheckResult): string | undefined => {
    if ('reject' in r) return r.reject;
    factors.push(r.factor);
    if (r.note) notes.push(r.note);
    return undefined;
  };
  if (s.visualPreference === 'images_only' && c.kind === 'video') return reject('Images only');
  if (s.visualPreference === 'videos_only' && c.kind === 'image') return reject('Videos only');

  const known = knownWords(sc.context);
  // People: verify identity from the entity's Wikidata image, a full-name caption or a Commons category.
  if (concept.type === 'portrait') {
    const person = concept.entities.map((k) => sc.entities.get(k)).find((e) => e?.kind === 'person') ?? sc.entities.get(concept.subjectKey);
    const v = verifyPerson(c, concept, person, known);
    if ('reject' in v) return reject(v.reject);
    out.verification = { level: v.level, detail: v.detail };
    factors.push(v.factor);
  } else if (c.pass !== 'direct') {
    // Required terms must be present in the metadata.
    // Contextual phrases must be in the title or caption: a category such as "Gangs" on an unrelated file is not enough.
    const reqText = concept.type === 'contextual' ? `${c.title} ${c.description}` : text;
    const stems = new Set(contentTerms(reqText));
    for (const t of concept.requiredTerms) {
      // Exact word, or the same word stem ("guides" for "guide").
      if (!containsPhrase(reqText, t) && !(t.split(/\s+/).length === 1 && stems.has(stemTerm(t.toLowerCase())))) return reject(`Metadata does not mention “${t}”`);
    }
  }
  for (const check of [unusableCheck, locationCheck, unrelatedPersonCheck]) {
    const r = apply(check(c, concept, sc.context));
    if (r) return reject(r);
  }
  {
    const r = apply(periodCheck(c, concept, concept.period)) ?? apply(sensitiveCheck(c, concept, `${sc.narration ?? ''} ${concept.subject}`));
    if (r) return reject(r);
  }
  const nearPlace = (() => {
    if (!concept.place || !c.coords) return false;
    const pe = sc.context.entities.find((e) => normalizeKey(e.name) === normalizeKey(concept.place!));
    return !!pe?.coords && geoKm(c.coords, pe.coords) < 60;
  })();
  if (concept.requiredAny?.length && c.pass !== 'direct' && !nearPlace && !c.origin) {
    if (!concept.requiredAny.some((t) => mentionsAsEntity(text, t, known))) return reject(`Metadata does not mention ${concept.requiredAny[0]}`);
  }
  // Tiny images (logos, icons, thumbnails) are never usable as a full-screen visual.
  if (c.kind === 'image' && c.width && c.height && Math.max(c.width, c.height) < MIN_LONG_SIDE && c.pass !== 'direct') {
    return reject(`Resolution too low (${c.width}×${c.height})`);
  }
  const niche = nicheProfile(sc.context.niche);
  if (niche.avoidPeoplePhotosForContext && concept.type !== 'portrait' && PRIVATE_PERSON_CRIME.test(text)) {
    return reject('May depict private individuals in a criminal context');
  }
  // Images about a specific accused/wanted/convicted person must never stand in for someone else.
  if (niche.avoidPeoplePhotosForContext && concept.type !== 'portrait' && concept.type !== 'document' && NAMED_PERSON_CRIME.test(text) && !DOCUMENT_HINT.test(text)) {
    return reject('About a specific person accused or wanted for a crime');
  }

  // --- semantic relevance
  const subjectTerms = contentTerms(concept.subject);
  const weighted = uniq([...subjectTerms, ...concept.terms]).map((t) => ({ term: t, weight: subjectTerms.includes(t) ? 2 : 1 }));
  const docTerms = new Set(contentTerms(text));
  let hit = 0;
  let total = 0;
  for (const q of weighted) {
    total += q.weight;
    if (docTerms.has(q.term)) hit += q.weight;
  }
  let semantic = total ? hit / total : 0;
  const subjectHit = subjectTerms.length ? subjectTerms.filter((t) => docTerms.has(t)).length / subjectTerms.length : 0;
  semantic = Math.min(1, semantic * 0.5 + subjectHit * 0.7);
  if (c.pass === 'direct') semantic = Math.max(semantic, 0.9);

  // --- exact entity match
  let entity = 0.5;
  const ents = concept.entities.map((k) => sc.entities.get(k)).filter(Boolean) as Entity[];
  if (c.pass === 'direct') entity = 1;
  else if (ents.length) {
    const matched = ents.filter((e) => [e.name, ...e.aliases].some((n) => containsPhrase(text, n))).length;
    entity = matched / ents.length;
  } else if (containsPhrase(text, concept.subject)) entity = 1;

  // --- historical accuracy
  const targetYear = concept.year ?? periodStart(concept.period) ?? sc.context.period.from ?? undefined;
  let historical = 0.6;
  if (targetYear && c.year) {
    const d = Math.abs(c.year - targetYear);
    historical = d <= 2 ? 1 : d <= 10 ? 0.8 : d <= 25 ? 0.5 : 0.25;
    if (concept.type === 'location' || concept.type === 'building') historical = Math.max(historical, 0.55); // places change slowly
  } else if (targetYear && targetYear < 1960 && !c.year) historical = 0.45;
  if (targetYear && targetYear < 1960 && (c.provider === 'pexels' || c.provider === 'pixabay')) historical = 0.15;

  // --- location accuracy
  let location = 0.6;
  if (concept.place) {
    const placeEnt = sc.context.entities.find((e) => normalizeKey(e.name) === normalizeKey(concept.place!));
    const names = [concept.place, ...(placeEnt?.aliases ?? [])];
    if (names.some((n) => containsPhrase(text, n))) location = 1;
    else if (c.coords && placeEnt?.coords && geoKm(c.coords, placeEnt.coords) < 60) location = 1;
    else location = 0.25;
  }

  // --- visual quality
  let quality = 0.6;
  const minSide = Math.min(c.width ?? 0, c.height ?? 0);
  if (minSide) quality = Math.min(1, minSide / targetMinSide(s.imageQuality));
  if (c.width && c.height) {
    const ratio = c.width / c.height;
    const want = s.aspectRatio === '16:9' || s.aspectRatio === 'automatic' ? 16 / 9 : s.aspectRatio === '9:16' ? 9 / 16 : 1;
    const diff = Math.abs(Math.log(ratio / want));
    const tol = s.aspectRatio === 'automatic' ? 0.5 : 0.8;
    quality *= Math.max(0.5, 1 - diff * tol);
  }
  if (c.kind === 'video') {
    if (sc.segmentDuration && c.durationSec) quality *= c.durationSec >= sc.segmentDuration ? 1 : Math.max(0.3, c.durationSec / sc.segmentDuration);
    if (/webm|ogg/.test(c.mime ?? '')) quality *= s.allowWebm ? 0.85 : 0;
    if (c.durationSec && c.durationSec > 3600) quality *= 0.7; // full films are heavy downloads
  }

  // --- source credibility
  let credibility = c.credibility;
  if (c.provider === 'pexels' || c.provider === 'pixabay') credibility *= 1 - niche.stockPenalty * 0.5;
  if (s.visualPreference === 'archives_first' && ['loc', 'archive', 'nasa', 'wikimedia'].includes(c.provider)) credibility = Math.min(1, credibility + 0.15);

  // --- diversity
  let diversity = 1;
  const last = sc.recent.slice(-3);
  const titleKey = normalizeKey(c.title).slice(0, 40);
  if (last.some((r) => r.creator && r.creator === c.creator && normalizeKey(r.title).slice(0, 40) === titleKey)) diversity = 0.2;
  else if (last.some((r) => normalizeKey(r.title).slice(0, 25) === titleKey.slice(0, 25) && titleKey.length > 10)) diversity = 0.4;
  else if (sc.recent.slice(-1).some((r) => r.provider === c.provider && r.kind === c.kind)) diversity = 0.85;
  // Generic stock overuse
  const isStock = c.provider === 'pexels' || c.provider === 'pixabay';
  if (isStock && (sc.recentCats ?? []).slice(-6).filter((r) => r.includes('stock')).length >= 2) diversity = Math.min(diversity, 0.3);

  // --- scene-adaptive weights
  const w = { ...s.weights };
  if (concept.type === 'portrait') w.entity *= 1.8;
  if (concept.type === 'location' || concept.type === 'building') w.location *= 1.6;
  if (concept.type === 'document' || concept.type === 'archival_photo') w.historical *= 1.3;
  if (concept.type === 'contextual') w.semantic *= 1.3;
  const sum = Object.values(w).reduce((a, b) => a + b, 0) || 1;
  const breakdown = { semantic, entity, historical, location, quality, credibility, diversity };
  let score = 0;
  for (const k of Object.keys(breakdown) as (keyof ScoreWeights)[]) score += (w[k] / sum) * breakdown[k];

  if (s.visualPreference === 'prefer_images') score += c.kind === 'image' ? 0.04 : -0.04;
  if (s.visualPreference === 'prefer_videos') score += c.kind === 'video' ? 0.04 : -0.04;
  if (s.visualPreference === 'automatic' && c.kind === 'video' && ['location', 'contextual', 'photo'].includes(concept.type) && semantic > 0.5) score += 0.02;
  if (semantic < 0.12 && c.pass !== 'direct') score *= 0.5; // essentially unrelated
  // The visual noun itself (courthouse, indictment, police…) must be present, not just the place name.
  if (concept.headTerms?.length && c.pass !== 'direct') {
    const headHit = concept.headTerms.some((h) => containsPhrase(text, h) || docTerms.has(stemTerm(h)));
    if (!headHit) score *= 0.55;
  }

  for (const f of factors) score *= f;
  score *= prefMultiplier(sc.prefs, pickCategories(concept, c), c.provider);
  if (notes.length) out.periodNote = notes.join('; ');
  out.score = Number(Math.max(0, Math.min(1, score)).toFixed(4));
  out.scoreBreakdown = Object.fromEntries(Object.entries(breakdown).map(([k, v]) => [k, Number(v.toFixed(3))]));
  out.eligible = isEligible(c.rights, s.rightsPolicy);
  return out;
}

/** Minimum score for automatic selection; deeper passes accept slightly broader matches. */
export function acceptThreshold(pass: Candidate['pass']): number {
  switch (pass) {
    case 'direct':
      return 0.4;
    case 'exact':
      return 0.5;
    case 'expanded':
      return 0.48;
    case 'archival':
      return 0.46;
    case 'contextual':
      return 0.44;
    default:
      return 0.45;
  }
}
