import nlp from 'compromise';
import type { Entity, GeoPoint, GlobalContext, GraphicSpec, ParsedSegment, SegmentPlan, Settings, StoryPeriod, StoryPosition, VisualCategory, VisualConcept, VisualRole, VisualType } from '../types';
import type { NarrationStream } from './entities';
import { contentTerms, extractYears, normalizeKey, splitSentences, stem, STOPWORDS, truncate, uniq, VISUALLY_EMPTY } from './text';
import { lookupGazetteer } from './gazetteer';
import { nicheProfile } from './niche';
import { conceptCategory, extractPeriod, ROLE_LADDER, roleOf, varietyPenalty } from './story';

/**
 * Turns each timestamp into a ranked list of visual concepts.
 *
 * Every segment is read together with the complete sentence(s) it belongs to, the
 * neighbouring narration and the global context, so a fragment such as "own name. These
 * New York Bloods..." is understood through its full sentence rather than searched literally.
 */

const RX = {
  legal: /\b(indict\w*|prosecut\w*|courts?|courthouse|courtroom|trial|jur(?:y|ors)|judges?|sentenc\w*|convict\w*|racketeering|rico|charged?|charges|lawsuit|testif\w*|verdict|attorneys?|plea|arrest\w*|federal case)\b/i,
  legalDoc: /\b(indictment|documents?|records?|filings?|report|guide|memo|letters?|ruling|transcripts?|warrant|affidavit|complaint|bulletin|assessment)\b/i,
  move: /\b(moved|migrat\w*|spread|expand\w*|travel+ed|fled|relocat\w*|arrived|crossed|journey|route|headed|sailed|marched|invaded|across the country)\b/i,
  compare: /\b(separate|different|versus|vs\.?|compar\w*|unlike|apart|rivals?|rivalry|both|neither|opposite|whereas|tell them apart)\b/i,
  event: /\b(war|battle|riots?|protests?|attacks?|bomb\w*|shootings?|massacre|fire|earthquake|flood|explosion|elections?|launch\w*|lifted off|liftoff|landed|landing|splash(?:ed)? ?down|crash|invasion|siege|revolution|strike|uprising|raid|ceremony|funeral|inauguration|stampede|collapse|disaster|opening|opened to the public|parade|march)\b/i,
  police: /\b(police|officers?|cops?|detectives?|nypd|lapd|fbi|dea|agents?|law enforcement|investigators?)\b/i,
  prison: /\b(prisons?|jails?|inmates?|incarcerat\w*|rikers|penitentiary|correctional|behind bars|locked up)\b/i,
  money: /\b(revenue|profits?|sales|billion|million|dollars?|\$\d|market|stock|shares)\b/i,
  science: /\b(cells?|atoms?|molecules?|planets?|stars?|galax\w*|orbit|rocket|telescope|dna|experiment)\b/i,
};

const PRONOUN_PERSON = /\b(he|him|his|himself|she|her|hers|herself)\b/i;
const PRONOUN_GROUP = /\b(they|them|their|theirs|themselves|the (?:gang|group|organi[sz]ation|crew|set|company|band|agency|government|movement|nation|church|army|family|cartel|union))\b/i;
const PRONOUN_PLACE = /\b(the (?:city|town|state|country|region|area|neighbou?rhood|island|borough|village)|there)\b/i;
const PRONOUN_YEAR = /\b(that year|the same year|this year|that decade|that time|those years)\b/i;

interface Span {
  key: string;
  start: number;
  end: number;
}

function escapeRx(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Locate every mention (name or alias) of each entity in the narration stream. */
export function entitySpans(stream: NarrationStream, entities: Entity[]): Span[] {
  const spans: Span[] = [];
  for (const e of entities) {
    const names = uniq([e.name, ...e.aliases.filter((a) => a.split(' ').length <= 4)]).filter((n) => n.length > 1);
    for (const n of names) {
      const rx = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRx(n)}(?![\\p{L}\\p{N}])`, 'gu');
      for (const m of stream.text.matchAll(rx)) spans.push({ key: e.key, start: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
    }
  }
  // Prefer the longest entity when spans overlap ("West Coast Bloods" over "Bloods"), but keep
  // places nested inside group names ("New York" inside "New York Bloods").
  spans.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
  const kept: Span[] = [];
  for (const s of spans) {
    const container = kept.find((k) => k.start <= s.start && k.end >= s.end);
    if (container) {
      if (container.key !== s.key && entities.find((e) => e.key === s.key)?.kind === 'place') kept.push(s);
      continue;
    }
    if (kept.some((k) => s.start < k.end && s.end > k.start)) continue;
    kept.push(s);
  }
  return kept;
}

function kmBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/** The most specific names for an entity: "Supreme Court of the United States" rather than "Supreme Court". */
function specificNames(e: Entity): string[] {
  const longer = e.aliases.filter((a) => a.length > e.name.length + 3 && normalizeKey(a).includes(normalizeKey(e.name)));
  return longer.length && e.wikidataId ? longer : [e.name, ...e.aliases];
}

function pointFor(e: Entity): GeoPoint | undefined {
  const g = lookupGazetteer(e.name) ?? e.aliases.map(lookupGazetteer).find(Boolean);
  if (g) return { name: e.name, lat: g.lat, lon: g.lon, source: 'Offline gazetteer (approximate centroid)', region: g.states?.length === 1 ? g.states[0] : undefined, highlight: g.states };
  if (e.coords) return { name: e.name, lat: e.coords.lat, lon: e.coords.lon, source: e.wikidataId ? `Wikidata ${e.wikidataId}` : 'Wikidata' };
  return undefined;
}

function key(s: string) {
  return normalizeKey(s);
}

function nounPhrases(text: string): string[] {
  const doc = nlp(text);
  const out: string[] = [];
  for (const np of doc.nouns().json() as any[]) {
    const t = String(np.text ?? '')
      .replace(/[.,;:!?"“”()]/g, '')
      .replace(/^(the|a|an|these|those|this|that|their|his|her|its|our|both)\s+/i, '')
      .trim();
    if (!t) continue;
    const words = t.split(/\s+/).filter((w) => !STOPWORDS.has(w.toLowerCase()));
    if (!words.length) continue;
    const head = stem(words[words.length - 1].toLowerCase());
    if (words.length === 1 && (VISUALLY_EMPTY.has(head) || VISUALLY_EMPTY.has(words[0].toLowerCase()))) continue;
    if (/^(they|them|he|she|it|who|we|you|i)$/i.test(t)) continue;
    out.push(words.slice(-3).join(' '));
  }
  return uniq(out);
}

/** Noun phrases about a person's role. Searching them returns photos of unrelated real people. */
const PERSON_ROLE =
  /\b(leaders?|members?|associates?|founders?|boss(?:es)?|bosses|men|man|woman|women|boys?|girls?|suspects?|victims?|killers?|rappers?|prosecutors?|defendants?|informants?|witness(?:es)?|brothers?|sisters?|sons?|daughters?|wife|husband|mother|father|friends?|kingpins?|soldiers?|gangsters?|teens?|youths?|people|person|individuals?|figures?|someone|anyone)$/i;

const EVENT_SYNONYMS: Record<string, string[]> = {
  launch: ['liftoff', 'launch pad'],
  landing: ['landed', 'lunar surface'],
  splashdown: ['recovery', 'splash down'],
  opening: ['opened', 'opening ceremony', 'dedication'],
  stampede: ['panic', 'crowd'],
};

/** Turns event verbs into the noun an archive would use ("lifted off" → "launch"). */
function eventNoun(ev: string): string {
  const e = ev.toLowerCase();
  if (/launch|lift/.test(e)) return 'launch';
  if (/land/.test(e)) return 'landing';
  if (/splash/.test(e)) return 'splashdown';
  if (/open/.test(e)) return 'opening';
  if (/bomb/.test(e)) return 'bombing';
  if (/shooting/.test(e)) return 'shooting';
  return e.replace(/s$/, '');
}

const NUMBER_WORDS = /^(?:(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|several|few|many|dozens?)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?)(?:\s+(?:hours?|days?|weeks?|months?|years?|minutes?|seconds?|times?|percent))?$/i;

function numberFacts(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\b(\d[\d,.]*\s*(?:%|percent|million|billion|thousand)?(?:-\w+)?)\s+([a-z][a-z-]+(?:\s[a-z-]+)?)/gi)) {
    const num = m[1].trim();
    if (/^(1[0-9]{3}|20[0-9]{2})$/.test(num)) continue; // years are handled separately
    const words = m[2].split(/\s+/);
    while (words.length && STOPWORDS.has(words[words.length - 1].toLowerCase())) words.pop();
    if (!words.length) continue;
    out.push(`${num} ${words.join(' ')}`.trim());
  }
  return out;
}

function baseConcept(type: VisualType, subject: string, rationale: string, score: number, extra: Partial<VisualConcept> = {}): VisualConcept {
  return {
    type,
    subject,
    subjectKey: key(subject),
    rationale,
    entities: [],
    requiredTerms: [],
    terms: [],
    queries: { exact: [subject], expanded: [], archival: [subject], contextual: [] },
    score,
    source: 'rules',
    ...extra,
  };
}

export interface PlannerInput {
  segments: ParsedSegment[];
  stream: NarrationStream;
  context: GlobalContext;
  settings: Pick<Settings, 'visualPreference' | 'generateGraphics'>;
}

export function planSegments(input: PlannerInput): SegmentPlan[] {
  const { segments, stream, context, settings } = input;
  const ents = new Map(context.entities.map((e) => [e.key, e]));
  const spans = entitySpans(stream, context.entities);
  const sentences = splitSentences(stream.text);
  const niche = nicheProfile(context.niche);
  const places = context.entities.filter((e) => e.kind === 'place');
  const mainPlace = places.sort((a, b) => b.mentions - a.mentions)[0];
  const topicEntity = ents.get(key(context.mainTopic));
  const plans: SegmentPlan[] = [];
  let lastYear: number | undefined;
  let lastPeriod: StoryPeriod | undefined;
  let lastPlace: Entity | undefined;
  let lastFocus: string | undefined;
  const info: { focus?: string; focusName?: string; period: StoryPeriod; place?: string; people: string[]; explicitPeriod: boolean }[] = [];
  let legalPlace: Entity | undefined;
  let legalPlaceSeg = -99;

  for (const seg of segments) {
    const [s0, s1] = stream.offsets[seg.index];
    const sentIdx = sentences.map((s, i) => (s.end > s0 && s.start < s1 + 1 ? i : -1)).filter((i) => i >= 0);
    const first = sentences[sentIdx[0]] ?? { start: s0, end: s1 };
    const last = sentences[sentIdx[sentIdx.length - 1]] ?? { start: s0, end: s1 };
    // Adaptive window: the complete sentence(s) covering the segment.
    const contextStart = Math.min(first.start, s0);
    const contextEnd = Math.max(last.end, s1);
    const contextText = stream.text.slice(contextStart, contextEnd);
    const segText = stream.text.slice(s0, s1);

    const segStems = new Set(contentTerms(segText));
    const inSeg = uniq([
      ...spans.filter((sp) => sp.start < s1 && sp.end > s0).map((sp) => sp.key),
      ...context.entities.filter((e) => !e.key.includes(' ') && e.kind !== 'person' && segStems.has(stem(e.key))).map((e) => e.key),
    ]);
    const inContext = uniq(spans.filter((sp) => sp.start < contextEnd && sp.end > contextStart).map((sp) => sp.key)).filter((k) => !inSeg.includes(k));
    const before = spans.filter((sp) => sp.end <= s0);
    const lastOf = (pred: (e: Entity) => boolean) => {
      for (let i = before.length - 1; i >= 0; i--) {
        const e = ents.get(before[i].key);
        if (e && pred(e)) return e;
      }
      return undefined;
    };

    // Coreference resolution for pronouns and definite descriptions.
    const resolved: string[] = [];
    const notes: string[] = [];
    if (PRONOUN_PERSON.test(segText)) {
      // The most salient person among those named in the last two sentences (and the story's subject):
      // "Johnson nominated him… He became the first…" refers to Marshall, not Johnson.
      const prevSents = sentences.filter((st) => st.end <= s0 + 1).slice(-2);
      const windowStart = prevSents[0]?.start ?? 0;
      const recentPeople = uniq(before.filter((sp) => sp.start >= windowStart).map((sp) => ents.get(sp.key)).filter((e): e is Entity => !!e && e.kind === 'person'));
      if (topicEntity?.kind === 'person' && !recentPeople.includes(topicEntity)) recentPeople.push(topicEntity);
      const salient = recentPeople.sort((a, b) => b.mentions - a.mentions)[0];
      const p = salient ?? lastOf((e) => e.kind === 'person');
      if (p) {
        resolved.push(p.key);
        notes.push(`“${segText.match(PRONOUN_PERSON)?.[0]}” → ${p.name}`);
      }
    }
    if (PRONOUN_GROUP.test(segText)) {
      const g = lastOf((e) => e.kind === 'organization') ?? topicEntity;
      if (g) {
        resolved.push(g.key);
        notes.push(`“${segText.match(PRONOUN_GROUP)?.[0]}” → ${g.name}`);
      }
    }
    if (PRONOUN_PLACE.test(segText)) {
      const pl = lastOf((e) => e.kind === 'place');
      if (pl) {
        resolved.push(pl.key);
        notes.push(`“${segText.match(PRONOUN_PLACE)?.[0]}” → ${pl.name}`);
      }
    }
    let years = extractYears(segText);
    if (!years.length) years = extractYears(contextText);
    if (!years.length && PRONOUN_YEAR.test(segText) && lastYear) years = [lastYear];
    if (years.length) lastYear = years[years.length - 1];

    // Story period: the timestamp's own words, then its sentence, then carried forward, then the whole story.
    const segP = extractPeriod(segText);
    const sentP = segP ? undefined : extractPeriod(contextText);
    let period: StoryPeriod;
    if (segP) period = { ...segP, source: segP.source === 'present' ? 'present' : 'segment' };
    else if (sentP) period = { ...sentP, source: sentP.source === 'present' ? 'present' : 'sentence' };
    else if (lastPeriod) period = { ...lastPeriod, source: lastPeriod.source === 'present' ? 'present' : 'inherited' };
    else if (context.period.from !== null) period = { from: context.period.from, to: context.period.to ?? context.period.from, source: 'topic' };
    else period = { source: 'none' };
    if (segP || sentP) lastPeriod = period;

    const explicit = inSeg.map((k) => ents.get(k)!).filter(Boolean);
    const contextual = [...inContext, ...resolved].map((k) => ents.get(k)!).filter(Boolean);
    const all = uniq([...explicit, ...contextual]);
    const ePersons = explicit.filter((e) => e.kind === 'person');
    const allPlaces = all.filter((e) => e.kind === 'place');
    const allOrgs = all.filter((e) => e.kind === 'organization');
    const localPlace = allPlaces[0] ?? lastOf((e) => e.kind === 'place') ?? mainPlace;
    const year = years[0] ?? (period.source === 'inherited' || period.source === 'sentence' || period.source === 'segment' ? period.year : undefined);

    // Scene focus: keep the current subject while it is still being discussed; otherwise the most
    // salient explicit entity (person > organisation > event > place).
    const present = new Set([...inSeg, ...resolved]);
    const prio = (e: Entity) => (e.kind === 'person' ? 0 : e.kind === 'organization' ? 1 : e.kind === 'event' ? 2 : e.kind === 'place' ? 3 : 4);
    let focus: string | undefined;
    if (lastFocus && present.has(lastFocus)) focus = lastFocus;
    else {
      const cand = [...explicit, ...contextual].filter((e) => e.kind !== 'date' && e.kind !== 'unknown').sort((a, b) => prio(a) - prio(b))[0];
      focus = cand?.key ?? lastFocus;
    }
    lastFocus = focus;
    if (allPlaces[0]) lastPlace = allPlaces[0];
    const activePlace = allPlaces[0] ?? lastPlace;
    const people = uniq([...explicit, ...contextual].filter((e) => e.kind === 'person').map((e) => e.key));
    info.push({ focus, focusName: focus ? ents.get(focus)?.name : undefined, period, place: activePlace?.name, people, explicitPeriod: !!(segP || sentP) });
    const concepts: VisualConcept[] = [];
    const sharedTerms = contentTerms(contextText).filter((t) => !VISUALLY_EMPTY.has(t));

    // 1. Named people → verified portrait
    for (const p of [...ePersons, ...contextual.filter((e) => e.kind === 'person')].filter((e) => e.name.includes(' ') || (e.wikidataId && (e.matchConfidence ?? 0) >= 0.6 && e.imageFile))) {
      const isExplicit = ePersons.includes(p);
      const parts = p.name.split(/\s+/);
      const c = baseConcept('portrait', p.name, isExplicit ? `Narration names ${p.name}; a verified photograph identifies him or her.` : `Narration refers back to ${p.name}.`, isExplicit ? 1.0 : 0.55, {
        entities: [p.key],
        requiredTerms: parts.length > 1 ? [parts[0], parts[parts.length - 1]] : [p.name],
        terms: contentTerms(`${p.name} ${p.description ?? ''}`),
        year: year ?? p.year,
      });
      c.queries = {
        exact: [p.name],
        expanded: uniq([...p.aliases.filter((a) => a.split(' ').length > 1), year ? `${p.name} ${year}` : '']).filter(Boolean),
        archival: [p.name],
        contextual: [],
      };
      concepts.push(c);
    }

    // 2. Geographic comparison or movement → map
    const geo = allPlaces.map((e) => ({ e, pt: pointFor(e) })).filter((x) => x.pt) as { e: Entity; pt: GeoPoint }[];
    // Distinct places only: "Brooklyn Bridge" and "Brooklyn" are one location, not two to compare.
    const geoUnique = geo
      .filter((g, i) => geo.findIndex((h) => h.e.key === g.e.key) === i)
      .filter((g, _i, arr) => !arr.some((h) => h !== g && h.e.key.length > g.e.key.length && h.e.key.includes(g.e.key)));
    const westCoastImplied = /\bwest coast\b/i.test(contextText) && !geoUnique.some((g) => /west coast/i.test(g.e.name));
    if (westCoastImplied) {
      const wc = lookupGazetteer('West Coast')!;
      geoUnique.push({ e: { key: 'west coast', name: 'West Coast', kind: 'place', mentions: 1, firstSegment: seg.index, segments: [], aliases: [] }, pt: { name: 'West Coast', lat: wc.lat, lon: wc.lon, source: 'Offline gazetteer (approximate centroid)', highlight: wc.states } });
    }
    const farApart = geoUnique.some((a, i) => geoUnique.slice(i + 1).some((b) => kmBetween(a.pt, b.pt) > 50));
    if (settings.generateGraphics && geoUnique.length >= 2 && farApart && (RX.compare.test(contextText) || RX.move.test(contextText))) {
      const pts = geoUnique.slice(0, 4).map((g) => g.pt);
      const subject = `Map: ${pts.map((p) => p.name).join(' vs ')}`;
      const spec: GraphicSpec = { kind: 'comparison_map', places: pts, title: pts.map((p) => p.name).join(' · ') };
      concepts.push(baseConcept('comparison_map', subject, 'Narration contrasts or connects places; a comparison map shows where they are.', 0.97, { graphic: spec, entities: geoUnique.map((g) => g.e.key) }));
    } else if (settings.generateGraphics && geoUnique.length >= 1 && RX.move.test(contextText)) {
      const pt = geoUnique[0].pt;
      concepts.push(baseConcept('map', `Map: ${pt.name}`, 'Narration describes movement; a locator map orients the viewer.', 0.72, { graphic: { kind: 'locator_map', places: [pt], title: pt.name }, entities: [geoUnique[0].e.key] }));
    }

    // 3. Legal context → courthouse / court documents
    if (RX.legal.test(contextText)) {
      const fed = /\bfederal\b/i.test(contextText);
      const legalSentences = sentences.filter((st) => st.start < contextEnd && st.end > contextStart && RX.legal.test(st.text));
      const placeInLegal = legalSentences
        .flatMap((st) => spans.filter((sp) => sp.start >= st.start && sp.end <= st.end).map((sp) => ents.get(sp.key)!))
        .find((e) => e && e.kind === 'place');
      if (placeInLegal) {
        legalPlace = placeInLegal;
        legalPlaceSeg = seg.index;
      }
      // A named court ("the Supreme Court") is its own building; a remembered city only stays valid briefly.
      const namedCourt = [...explicit, ...contextual].find((e) => (e.kind === 'organization' || e.kind === 'place' || e.kind === 'unknown') && /\bcourt$/i.test(e.name));
      const recentLegalPlace = legalPlace && seg.index - legalPlaceSeg <= 3 ? legalPlace : undefined;
      const courtPlace = namedCourt ? undefined : placeInLegal ?? recentLegalPlace ?? mainPlace;
      if (namedCourt) {
        const subj = `${namedCourt.name} building`;
        const c = baseConcept('building', subj, `Narration refers to the ${namedCourt.name}; its building sets the scene.`, inSeg.includes(namedCourt.key) ? 0.84 : 0.6, {
          entities: [namedCourt.key],
          requiredAny: specificNames(namedCourt),
          headTerms: ['building', 'court', 'courthouse', 'hall', 'chamber'],
          terms: contentTerms(`${subj} ${namedCourt.description ?? ''}`),
          year,
        });
        c.queries = { exact: [subj, namedCourt.name], expanded: namedCourt.aliases.slice(0, 2), archival: [`${namedCourt.name} ${year ?? ''}`.trim()], contextual: [namedCourt.name] };
        concepts.push(c);
      }
      if (courtPlace) {
        const localPlace = courtPlace;
        const subj = `${localPlace.name} ${fed ? 'federal courthouse' : 'courthouse'}`;
        const c = baseConcept('building', subj, `Legal proceedings in ${localPlace.name}; the courthouse sets the scene.`, inSeg.includes(localPlace.key) ? 0.9 : 0.62, {
          place: localPlace.name,
          entities: [localPlace.key],
          headTerms: ['courthouse', 'court house', 'court'],
          terms: contentTerms(`${subj} court courthouse ${fed ? 'united states district' : ''}`),
          year,
        });
        c.queries = {
          exact: [subj],
          expanded: uniq([`${localPlace.name} courthouse`, `United States Courthouse ${localPlace.name}`, ...localPlace.aliases.slice(0, 2).map((a) => `${a} courthouse`)]),
          archival: [`${localPlace.name} courthouse`],
          contextual: [fed ? 'United States courthouse' : 'courthouse', 'courtroom'],
        };
        concepts.push(c);
      }
      const docWord = (contextText.match(RX.legalDoc)?.[0] ?? (/\bindict/i.test(contextText) ? 'indictment' : 'court records')).toLowerCase();
      const subjectOrg = allOrgs.find((o) => inSeg.includes(o.key)) ?? allOrgs[0] ?? topicEntity;
      const subj = subjectOrg ? `${subjectOrg.name} ${docWord}` : `${docWord} document`;
      const c = baseConcept('document', subj, `Narration refers to a ${docWord}; searching for the original document or archival record.`, RX.legalDoc.test(segText) ? 0.88 : 0.6, {
        entities: subjectOrg ? [subjectOrg.key] : [],
        requiredAny: subjectOrg ? [subjectOrg.name, ...subjectOrg.aliases] : undefined,
        headTerms: [docWord, 'document', 'record', 'report', 'court'],
        terms: contentTerms(`${subj} ${docWord} document court`),
        year,
      });
      c.queries = {
        exact: [subj],
        expanded: uniq([year ? `${subj} ${year}` : '', ...(subjectOrg?.aliases.slice(0, 2).map((a) => `${a} ${docWord}`) ?? [])]).filter(Boolean),
        archival: [`${docWord} ${subjectOrg?.name ?? ''}`.trim()],
        contextual: subjectOrg ? [subjectOrg.name] : [`${docWord} document`],
      };
      concepts.push(c);
    }

    // 4. Organisations comparison → comparison graphic
    const orgsHere = uniq(allOrgs).filter((o, _i, arr) => !arr.some((p) => p !== o && p.key.includes(o.key) && p.key !== o.key && arr.length > 2));
    if (settings.generateGraphics && orgsHere.length >= 2 && RX.compare.test(contextText) && orgsHere.some((a, i) => orgsHere.slice(i + 1).some((b) => !a.key.includes(b.key) && !b.key.includes(a.key)))) {
      const pairs = orgsHere.flatMap((a, i) => orgsHere.slice(i + 1).map((b) => [a, b] as const)).filter(([a, b]) => !a.key.includes(b.key) && !b.key.includes(a.key));
      const [a, b] = pairs[pairs.length - 1] ?? orgsHere.slice(-2);
      const sentence = truncate(contextText.replace(/\s+/g, ' '), 170);
      concepts.push(
        baseConcept('comparison', `${a.name} vs ${b.name}`, 'Narration contrasts two groups; a labelled comparison graphic keeps them distinct.', 0.8, {
          graphic: { kind: 'comparison', left: a.name, right: b.name, caption: sentence, title: `${a.name} · ${b.name}` },
          entities: [a.key, b.key],
        }),
      );
    }

    // 5. Organisations
    for (const o of allOrgs) {
      const isExplicit = inSeg.includes(o.key);
      const suffix = context.niche === 'business' ? ' headquarters' : '';
      const subj = `${o.name}${suffix}`;
      const isResolved = resolved.includes(o.key);
      const c = baseConcept(context.niche === 'business' ? 'building' : 'archival_photo', subj, `Narration concerns ${o.name}.`, isExplicit ? 0.74 : isResolved ? 0.52 : 0.42, {
        entities: [o.key],
        requiredTerms: [],
        requiredAny: specificNames(o),
        terms: contentTerms(`${o.name} ${o.description ?? ''}`),
        year,
      });
      c.queries = {
        exact: uniq([subj, o.name]),
        expanded: uniq([...o.aliases.slice(0, 3), localPlace ? `${o.name} ${localPlace.name}` : '']).filter(Boolean),
        archival: [o.name],
        contextual: localPlace ? [`${localPlace.name} ${niche.locationSuffixes[0] ?? ''}`.trim()] : [],
      };
      concepts.push(c);
    }

    // 6. Places
    for (const pl of allPlaces) {
      const isExplicit = inSeg.includes(pl.key);
      const firstMention = pl.firstSegment === seg.index;
      const subj = pl.name;
      const c = baseConcept('location', subj, `Narration places the scene in ${pl.name}.`, isExplicit ? (firstMention ? 0.8 : 0.7) : 0.4, {
        place: pl.name,
        entities: [pl.key],
        requiredAny: [pl.name, ...pl.aliases],
        terms: contentTerms(`${pl.name} ${pl.description ?? ''}`),
        year,
      });
      c.queries = {
        exact: [pl.name],
        expanded: uniq([...niche.locationSuffixes.map((s) => `${pl.name} ${s}`), ...pl.aliases.slice(0, 2)]),
        archival: [year && year < 1990 ? `${pl.name} ${Math.floor(year / 10) * 10}s` : pl.name],
        contextual: [`${pl.name} skyline`, `${pl.name} aerial`],
      };
      concepts.push(c);
      if (settings.generateGraphics && isExplicit && firstMention && pointFor(pl) && ['travel', 'history', 'biblical'].includes(context.niche)) {
        const pt = pointFor(pl)!;
        concepts.push(baseConcept('map', `Map: ${pl.name}`, `First mention of ${pl.name}; a locator map orients the viewer.`, 0.66, { graphic: { kind: 'locator_map', places: [pt], title: pl.name }, entities: [pl.key] }));
      }
    }

    // 7a. Named events and cases ("Brown v. Board of Education", "Battle of Gettysburg")
    for (const e of all.filter((x) => x.kind === 'event')) {
      const isExplicit = inSeg.includes(e.key);
      const short = e.name.replace(/\s+of\s+[\p{Lu}][\p{L}]+$/u, '');
      const c = baseConcept('archival_photo', e.name, `Narration refers to ${e.name}; archival material about it.`, isExplicit ? 0.86 : 0.5, {
        role: 'event',
        entities: [e.key],
        requiredAny: uniq([e.name, short, ...e.aliases]),
        terms: contentTerms(`${e.name} ${e.description ?? ''}`),
        year,
      });
      c.queries = { exact: uniq([e.name, short]), expanded: e.aliases.slice(0, 2), archival: [year ? `${short} ${year}` : short], contextual: [] };
      concepts.push(c);
    }

    // 7. Events
    const ev = (segText.match(RX.event) ?? contextText.match(RX.event))?.[0];
    if (ev) {
      const noun = eventNoun(ev);
      // "Apollo 11 launch 1969", "Brooklyn Bridge opening 1883": the subject plus the event, not raw verbs.
      const subjectName = topicEntity && topicEntity.kind !== 'person' && !/war|battle|riot|protest|election/i.test(noun) ? topicEntity.name : localPlace?.name ?? '';
      const subj = `${subjectName} ${noun} ${year ?? ''}`.replace(/\s+/g, ' ').trim();
      const evScore = RX.event.test(segText) ? (years.length || period.source === 'inherited' || period.source === 'sentence' ? 0.86 : 0.76) : 0.5;
      const c = baseConcept('archival_photo', subj, `Narration describes a ${noun}; archival imagery of the event.`, evScore, {
        role: 'event',
        place: localPlace?.name,
        headTerms: uniq([noun, ev.toLowerCase(), ...EVENT_SYNONYMS[noun] ?? []]),
        terms: contentTerms(`${subj} ${localPlace?.name ?? ''}`),
        year,
      });
      c.queries = {
        exact: uniq([subj, `${subjectName} ${noun}`.trim()]),
        expanded: uniq([`${localPlace?.name ?? ''} ${noun}`.trim(), ...(EVENT_SYNONYMS[noun] ?? []).slice(0, 1).map((w) => `${subjectName} ${w}`.trim())]),
        archival: [subj],
        contextual: [noun],
      };
      concepts.push(c);
    }

    // 8. Timeline when several dates are discussed together
    const distinctYears = uniq(extractYears(contextText)).sort((a, b) => a - b);
    if (settings.generateGraphics && distinctYears.length >= 2) {
      const events = distinctYears.slice(0, 6).map((y) => {
        const sent = sentences.find((s) => s.start < contextEnd && s.end > contextStart && s.text.includes(String(Math.abs(y))));
        return { year: y, label: truncate((sent?.text ?? '').replace(/\s+/g, ' '), 90) };
      });
      concepts.push(baseConcept('timeline', `Timeline ${distinctYears.join('–')}`, 'Several dates in one passage; a timeline built from the narration.', 0.68, { graphic: { kind: 'timeline', events, title: context.mainTopic } }));
    }

    // 9. Bar chart only from numbers stated in the narration (never invented).
    const yearValues = [...contextText.matchAll(/\b(?:in|by)\s+(1[5-9]\d{2}|20\d{2})\b[^.]{0,40}?\b(\d[\d,.]*)\s*(%|percent|million|billion|thousand)?/gi)].map((m) => ({
      label: m[1],
      value: Number(m[2].replace(/,/g, '')),
      unit: m[3] ?? '',
    }));
    if (settings.generateGraphics && yearValues.length >= 2 && yearValues.every((v) => Number.isFinite(v.value))) {
      concepts.push(
        baseConcept('chart', `Chart: ${yearValues.map((v) => v.label).join(', ')}`, 'Narration states figures for several years; chart drawn only from those stated values.', 0.82, {
          graphic: { kind: 'bar_chart', bars: yearValues.map((v) => ({ label: v.label, value: v.value })), title: truncate(contextText, 80), unit: yearValues[0].unit },
        }),
      );
    }

    // 10. Police / prison / money / science contextual scenes
    const ctxPlace = explicit.find((e) => e.kind === 'place')?.name ?? '';
    const storyPlace = ctxPlace || (context.entities.filter((e) => e.kind === 'place' && !lookupGazetteer(e.name)?.kind?.includes('region')).sort((a, b) => a.firstSegment - b.firstSegment)[0]?.name ?? '');
    if (RX.police.test(segText)) {
      const w = segText.match(RX.police)?.[0].toLowerCase() ?? 'police';
      const subj = `${storyPlace} ${/fbi|dea|agent/.test(w) ? w.toUpperCase() : 'police'}`.trim();
      const c = baseConcept('photo', subj, 'Narration mentions law enforcement.', 0.62, { place: storyPlace || undefined, headTerms: ['police', 'nypd', 'lapd', 'fbi', 'officer', 'patrol'], terms: contentTerms(`${subj} police`), year });
      c.queries = { exact: [subj], expanded: [`${storyPlace} police department`.trim(), `${storyPlace} police car`.trim()], archival: [subj], contextual: ['police car', 'police officers'] };
      concepts.push(c);
    }
    if (RX.prison.test(segText)) {
      const subj = `${ctxPlace} prison`.trim();
      const c = baseConcept('building', subj, 'Narration mentions prison.', 0.62, { place: ctxPlace || undefined, headTerms: ['prison', 'jail', 'penitentiary', 'correctional'], terms: contentTerms(`${subj} jail correctional`), year });
      c.queries = { exact: [subj], expanded: [`${ctxPlace} jail`.trim(), 'Rikers Island'].filter((q) => ctxPlace.includes('New York') || q !== 'Rikers Island'), archival: [subj], contextual: ['prison', 'jail cell'] };
      concepts.push(c);
    }

    // 11. Salient numbers → stat card (verbatim from narration)
    const facts = numberFacts(segText.length > 12 ? segText : contextText);
    if (settings.generateGraphics && facts.length) {
      const f = facts[0];
      concepts.push(
        baseConcept('stat_card', `Figure: ${f}`, 'A figure stated in the narration, shown verbatim.', 0.34, {
          graphic: { kind: 'stat_card', value: f.split(' ')[0], caption: truncate(contextText.replace(/\s+/g, ' '), 140), title: context.mainTopic },
        }),
      );
    }

    // 12. Contextual noun phrases (resolved meaning, never raw fragments)
    const nps = nounPhrases(contextText).filter((np) => {
      const k = key(np);
      if (PERSON_ROLE.test(np)) return false; // any photo would show some other, specific person
      if (NUMBER_WORDS.test(np)) return false; // "twenty-four", "three weeks": nothing to show
      return !context.entities.some((e) => e.key === k || k.includes(e.key) || e.aliases.some((a) => key(a) === k)) && np.split(' ').some((w) => /\p{L}{4,}/u.test(w) && !VISUALLY_EMPTY.has(stem(w.toLowerCase())));
    });
    for (const np of nps.slice(0, 2)) {
      const subj = ctxPlace && !RX.science.test(np) ? `${np} ${ctxPlace}` : np;
      // Every content word of the phrase must be in the metadata ("gang guide" ≠ "Badgemaker guide").
      const npWords = np.split(/\s+/);
      const head = npWords[npWords.length - 1];
      const required = uniq([...npWords.filter((w) => /\p{L}{3,}/u.test(w) && !STOPWORDS.has(w.toLowerCase()) && !VISUALLY_EMPTY.has(stem(w.toLowerCase()))), /\p{L}{3,}/u.test(head) ? head : ''].filter(Boolean));
      const c = baseConcept('contextual', subj, `Supporting imagery for “${np}”.`, 0.38, { terms: contentTerms(subj), requiredTerms: required.slice(0, 3), headTerms: [np.split(' ').slice(-1)[0].toLowerCase()], place: ctxPlace || undefined, year });
      const withTopic = topicEntity && topicEntity.kind !== 'person' && !key(np).includes(topicEntity.key) ? `${np} ${topicEntity.name}` : '';
      c.queries = { exact: uniq([withTopic, subj].filter(Boolean)), expanded: [np], archival: uniq([withTopic, np].filter(Boolean)), contextual: [np] };
      concepts.push(c);
    }

    // 13. Topic fallback
    if (topicEntity) {
      // Period-aware imagery of the main subject (e.g. "Brooklyn Bridge 1870s" while the narration is in the 1870s).
      const archivalNiche = ['true_crime', 'history', 'biblical', 'hiphop'].includes(context.niche);
      const decade = period.from !== undefined && period.from > 1800 && period.source !== 'present' && period.source !== 'none' ? `${Math.floor(period.from / 10) * 10}s` : '';
      const subj = decade && archivalNiche ? `${topicEntity.name} ${decade}` : topicEntity.name;
      const c = baseConcept(archivalNiche ? 'archival_photo' : 'contextual', subj, `Imagery of the main subject, ${topicEntity.name}${decade ? `, from the ${decade}` : ''}.`, 0.33, {
        entities: [topicEntity.key],
        requiredAny: [topicEntity.name, ...topicEntity.aliases],
        terms: contentTerms(`${topicEntity.name} ${topicEntity.description ?? ''}`),
        year,
      });
      c.queries = {
        exact: uniq([subj, topicEntity.name]),
        expanded: topicEntity.aliases.slice(0, 3),
        archival: uniq([decade ? `${topicEntity.name} ${decade}` : topicEntity.name, year ? `${topicEntity.name} ${year}` : '']).filter(Boolean),
        contextual: mainPlace ? [`${mainPlace.name} ${niche.locationSuffixes[0] ?? ''}`.trim()] : [],
      };
      concepts.push(c);
    }
    if (!concepts.length && mainPlace) {
      concepts.push(baseConcept('location', mainPlace.name, 'Fallback: the story’s main location.', 0.25, { place: mainPlace.name, entities: [mainPlace.key] }));
    }

    // Visual preference filters
    let usable = concepts;
    if (settings.visualPreference === 'videos_only') usable = concepts.filter((c) => !c.graphic && c.type !== 'portrait' && c.type !== 'document');
    if (!usable.length) usable = concepts.filter((c) => !c.graphic);

    // Shared terms enrich every concept's relevance profile
    for (const c of usable) {
      c.terms = uniq([...c.terms, ...sharedTerms.slice(0, 12)]);
      c.queries.exact = uniq(c.queries.exact.map((q) => q.trim()).filter((q) => q.length > 1));
      c.queries.expanded = uniq(c.queries.expanded.map((q) => q.trim()).filter((q) => q.length > 1 && !c.queries.exact.includes(q)));
      c.queries.archival = uniq(c.queries.archival.map((q) => q.trim()).filter((q) => q.length > 1));
      c.queries.contextual = uniq(c.queries.contextual.map((q) => q.trim()).filter((q) => q.length > 1));
    }

    // A place mentioned as the setting of an event in this timestamp is secondary to the event itself
    // ("the crew splashed down in the Pacific Ocean" → the splashdown, not a picture of the ocean).
    if (concepts.some((c) => roleOf(c) === 'event' && c.score >= 0.76)) {
      for (const c of concepts) if (c.type === 'location') c.score -= 0.15;
    }

    // Deduplicate concepts by subject, keep best score
    const bySubject = new Map<string, VisualConcept>();
    for (const c of usable) {
      const prev = bySubject.get(c.subjectKey);
      if (!prev || prev.score < c.score) bySubject.set(c.subjectKey, c);
    }
    const ranked = [...bySubject.values()].sort((a, b) => b.score - a.score);

    for (const c of ranked) {
      c.period = period;
      if (c.year === undefined && year !== undefined && !c.graphic) c.year = year;
      c.role = roleOf(c);
    }

    plans.push({
      segmentIndex: seg.index,
      contextText,
      resolvedText: notes.length ? `${contextText} [${notes.join('; ')}]` : contextText,
      entities: inSeg,
      resolvedEntities: uniq([...inContext, ...resolved]),
      years,
      concepts: ranked,
      chosen: 0,
    });
  }

  applyContinuity(plans, info);
  return plans;
}

/**
 * Groups timestamps into scenes (runs about the same subject and period) and orders each timestamp's
 * concepts so consecutive timestamps get complementary visuals: establishing shot, person, record,
 * geography, event; adapted to what the narration actually offers.
 */
export function applyContinuity(plans: SegmentPlan[], info: { focus?: string; focusName?: string; period: StoryPeriod; place?: string; people: string[]; explicitPeriod: boolean }[]) {
  // 1. Scenes
  const sceneOf: number[] = [];
  let sceneId = 0;
  for (let i = 0; i < plans.length; i++) {
    if (i > 0) {
      const prev = info[i - 1];
      const cur = info[i];
      const focusChanged = cur.focus !== prev.focus;
      const pe = prev.period.year ?? prev.period.from;
      const ce = cur.period.year ?? cur.period.from;
      const periodJump = cur.explicitPeriod && pe !== undefined && ce !== undefined && Math.abs(ce - pe) > 3;
      if (focusChanged || periodJump) sceneId++;
    }
    sceneOf.push(sceneId);
  }
  const sceneLen = new Map<number, number>();
  for (const id of sceneOf) sceneLen.set(id, (sceneLen.get(id) ?? 0) + 1);

  // 2. Ordering with role ladder + variety
  const recentSubjects: string[] = [];
  const recentCats: VisualCategory[][] = [];
  let lastChosen: VisualConcept | undefined;
  let usedRoles = new Set<VisualRole>();
  let pos = 0;
  void pos;
  for (let i = 0; i < plans.length; i++) {
    const plan = plans[i];
    if (i === 0 || sceneOf[i] !== sceneOf[i - 1]) {
      usedRoles = new Set();
      pos = 0;
    } else pos++;
    const len = sceneLen.get(sceneOf[i]) ?? 1;
    const sameScene = i > 0 && sceneOf[i] === sceneOf[i - 1];
    const prevRole = sameScene && lastChosen ? roleOf(lastChosen) : undefined;
    const available = new Set(plan.concepts.map((c) => roleOf(c)));
    // The next unused rung of the ladder that this timestamp can actually supply.
    let desired: VisualRole | undefined;
    if (len >= 2) desired = ROLE_LADDER.find((r) => !usedRoles.has(r) && available.has(r));
    for (const c of plan.concepts) {
      let s = c.score;
      const role = roleOf(c);
      if (desired && role === desired) s += 0.15;
      // Real footage/records first: generated data cards are used when nothing real fits.
      if (role === 'data') s -= 0.12;
      if (prevRole && role === prevRole) s -= lastChosen && lastChosen.subjectKey !== c.subjectKey ? 0.15 : 0.3;
      if (recentSubjects.slice(-2).includes(c.subjectKey)) s -= 0.5;
      else if (recentSubjects.slice(-6).includes(c.subjectKey)) s -= 0.2;
      if (c.graphic && lastChosen?.graphic) s -= 0.15;
      // Something the narration names explicitly resists variety penalties (an editor would still show it).
      s -= varietyPenalty([conceptCategory(c)], recentCats) * (c.score >= 0.85 ? 0.5 : 0.8);
      c.adjusted = Number(s.toFixed(3));
    }
    plan.concepts.sort((a, b) => (b.adjusted ?? b.score) - (a.adjusted ?? a.score));
    const chosen = plan.concepts[0];
    if (chosen) {
      recentSubjects.push(chosen.subjectKey);
      recentCats.push([conceptCategory(chosen)]);
      usedRoles.add(roleOf(chosen));
      lastChosen = chosen;
    }
    const inf = info[i];
    const story: StoryPosition = {
      sceneId: sceneOf[i],
      scenePos: pos,
      sceneLength: len,
      focus: inf.focus,
      focusName: inf.focusName,
      period: inf.period,
      place: inf.place,
      people: inf.people,
    };
    plan.story = story;
  }
}

