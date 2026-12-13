// Editorial checks applied to every candidate before it can be used: historical period, identity of
// pictured people, unrelated people, placeholders/unusable files and wrong locations.
// All checks work on metadata (title, caption, categories, dates, coordinates): never on pixels.
import nlp from 'compromise';
import type { Candidate, Entity, GlobalContext, StoryPeriod, VisualConcept } from '../types';
import { containsPhrase, extractYears, mentionsAsEntity, normalizeKey } from '../nlp/text';
import { CURRENT_YEAR, periodEnd, periodLabel, periodStart, roleOf } from '../nlp/story';
import { lookupGazetteer } from '../nlp/gazetteer';

export type CheckResult = { reject: string } | { factor: number; note?: string };

export function geoKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

// ---------------------------------------------------------------- dates

const MODERN_MARKERS = /\b(drone|dji|4k|uhd|smartphone|iphone|selfie|instagram|unsplash|led (?:screen|billboard)|tesla|wi-?fi|covid|2020s)\b/i;

/** Best estimate of when an image was made: capture/creation date, else a year in the title. */
export function candidateYear(c: Pick<Candidate, 'year' | 'date' | 'title' | 'description'>): { year?: number; source: 'date' | 'title' | 'marker' | 'none' } {
  if (c.year && c.year > 1000 && c.year <= CURRENT_YEAR) return { year: c.year, source: 'date' };
  const fromDate = extractYears(c.date ?? '').filter((y) => y > 1000 && y <= CURRENT_YEAR);
  if (fromDate.length) return { year: fromDate[0], source: 'date' };
  const fromTitle = extractYears(c.title).filter((y) => y > 1000 && y <= CURRENT_YEAR);
  if (fromTitle.length === 1) return { year: fromTitle[0], source: 'title' };
  if (MODERN_MARKERS.test(`${c.title} ${c.description}`)) return { year: CURRENT_YEAR - 5, source: 'marker' };
  return { source: 'none' };
}

/**
 * Historical period accuracy. A visual newer than the period being narrated:
 * - is rejected for records, events and archival material (it would mislead);
 * - is allowed, with a penalty and a visible "modern view" label, for places, maps and context.
 */
export function periodCheck(c: Candidate, concept: VisualConcept, period: StoryPeriod | undefined): CheckResult {
  if (c.provider === 'generated') return { factor: 1 };
  const end = periodEnd(period);
  const start = periodStart(period);
  if (end === undefined || period?.source === 'present' || end >= CURRENT_YEAR - 2) return { factor: 1 };
  const { year, source } = candidateYear(c);
  const role = roleOf(concept);
  const label = periodLabel(period);
  // Older stories tolerate a wider gap (an 1880s event photographed in 1890 is still period imagery).
  const tol = Math.round(Math.max(4, Math.min(20, (CURRENT_YEAR - end) * 0.1)));
  if (year === undefined) {
    // Undated material for an old period: stock and modern-looking sources are unlikely to be period images.
    if (end < 1950 && (c.provider === 'pexels' || c.provider === 'pixabay') && role !== 'establishing' && role !== 'context') return { reject: `Stock image for a ${label} story` };
    return { factor: end < 1950 && !['loc', 'archive'].includes(c.provider) ? 0.95 : 1 };
  }
  if (year > end + tol) {
    const note = `Modern view (${source === 'marker' ? 'modern image' : year}) for a ${label} passage`;
    if (role === 'record' || role === 'event') return { reject: `Image from ${year} cannot show a ${label} ${role === 'event' ? 'event' : 'record'}` };
    if (role === 'person') {
      // A later photo of the same person is acceptable but less faithful.
      return { factor: 0.85, note: `Photo from ${year}; narration is about ${label}` };
    }
    return { factor: role === 'establishing' ? 0.82 : 0.75, note };
  }
  if (start !== undefined && year < start - 40 && (role === 'event' || role === 'record')) return { factor: 0.6, note: `Image from ${year} predates the ${label} passage` };
  return { factor: 1 };
}

// ---------------------------------------------------------------- people

const NOT_DEPICTED_REL =
  '(?:grave|graves|tomb|tombstone|headstone|house|home|residence|birthplace|childhood home|statue|bust|memorial|monument|plaque|marker|funeral|signature|autograph|son|daughter|wife|husband|mother|father|brother|sister|widow|grandson|granddaughter|car|office|street|avenue|school|library|award|book|album|cover|papers|collection|estate|portrait painting|mural)';

function escapeRx(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Verifies that a portrait candidate really shows the named person. Accepted evidence, strongest first:
 * the entity's own Wikidata image (P18), a caption/title naming the person in full, or a Commons
 * category named after the person. Surname-only mentions and "grave of / statue of / son of X" fail.
 */
export function verifyPerson(c: Candidate, concept: VisualConcept, person: Entity | undefined, known: Set<string>): { reject: string } | { level: 'wikidata' | 'caption' | 'category'; detail: string; factor: number } {
  const name = person?.name ?? concept.subject;
  if (c.pass === 'direct' && person?.imageFile && concept.subjectKey === person.key && (person.matchConfidence ?? 0) >= 0.6) {
    return { level: 'wikidata', detail: `Image of Wikidata item ${person.wikidataId ?? ''} (${person.description ?? name})`.trim(), factor: 1 };
  }
  const fullNames = [name, ...(person?.aliases ?? []).filter((a) => a.trim().split(/\s+/).length >= 2)];
  const caption = `${c.title} ${c.description}`;
  // "Statue of X", "X's grave", "son of X": the name is there but the person is not shown.
  for (const n of fullNames) {
    const rel = new RegExp(`\\b${NOT_DEPICTED_REL}\\s+(?:of|for)\\s+(?:the\\s+)?${escapeRx(n)}`, 'i');
    const poss = new RegExp(`${escapeRx(n)}(?:'s|’s)\\s+${NOT_DEPICTED_REL}\\b`, 'i');
    if (rel.test(caption) || poss.test(caption)) return { reject: `Mentions ${name} but shows something else (grave, statue, relative or property)` };
  }
  const reversed = fullNames.map((n) => {
    const parts = n.split(/\s+/);
    return parts.length >= 2 ? `${parts[parts.length - 1]}, ${parts.slice(0, -1).join(' ')}` : '';
  });
  const captionHit = fullNames.some((n) => mentionsAsEntity(caption, n, known)) || reversed.some((r) => r && caption.toLowerCase().includes(r.toLowerCase()));
  const category = c.tags.find((t) => fullNames.some((n) => normalizeKey(t) === normalizeKey(n) || normalizeKey(t).startsWith(`${normalizeKey(n)} `)));
  if (!captionHit && !category) return { reject: `Identity not verified: caption does not name ${name} in full` };
  const { year } = candidateYear(c);
  if (year && person?.year && person.year > 1000 && year < person.year) return { reject: `Image from ${year} predates ${name} (born ${person.year})` };
  let factor = 1;
  if (year && person?.deathYear && year > person.deathYear + 2) factor = 0.6; // likely a later reproduction or memorial
  if (category && captionHit) return { level: 'caption', detail: `Caption names “${name}” and the file is in Commons category “${category}”`, factor };
  if (category) return { level: 'category', detail: `Commons category “${category}”`, factor: factor * 0.95 };
  return { level: 'caption', detail: `Caption names “${name}”`, factor };
}

const PORTRAIT_HINT = /\b(portrait|headshot|head shot|mugshot|mug shot|photo(?:graph)? of|picture of|official photo|close-?up of|posing|poses|smiling|in \d{4}\b)/i;

/** Names of people that appear in a candidate's title (compromise NER + "Firstname Lastname" heuristics). */
export function peopleInTitle(title: string): string[] {
  const clean = title.replace(/[_]/g, ' ').replace(/\(\d+\)/g, ' ');
  const out = new Set<string>();
  try {
    for (const p of nlp(clean).people().out('array') as string[]) {
      const t = p.replace(/[^\p{L}\s.'’-]/gu, '').trim();
      if (t.split(/\s+/).length >= 2) out.add(t);
    }
  } catch {
    /* NER is best effort */
  }
  return [...out];
}

/**
 * Rejects images whose caption is about a specific person who is not part of this story,
 * when the image looks like a picture of that person. Never substitute unrelated people.
 */
export function unrelatedPersonCheck(c: Candidate, concept: VisualConcept, ctx: GlobalContext): CheckResult {
  if (c.provider === 'generated') return { factor: 1 };
  const names = peopleInTitle(c.title);
  if (!names.length) return { factor: 1 };
  const storyPeople = ctx.entities.filter((e) => e.kind === 'person' || e.kind === 'unknown');
  const isStoryPerson = (n: string) => storyPeople.some((e) => [e.name, ...e.aliases].some((a) => containsPhrase(n, a) || containsPhrase(a, n)));
  const strangers = names.filter((n) => !isStoryPerson(n) && !ctx.entities.some((e) => e.kind !== 'person' && containsPhrase(n, e.name)));
  if (!strangers.length) return { factor: 1 };
  const bare = c.title.replace(/[\d_().,-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const titleIsName = strangers.some((n) => bare.length <= n.length + 12);
  if (concept.type === 'portrait' || PORTRAIT_HINT.test(`${c.title} ${c.description}`) || titleIsName) {
    return { reject: `Shows ${strangers[0]}, who is not part of this story` };
  }
  return { factor: 0.85 };
}

// ---------------------------------------------------------------- unusable media

const PLACEHOLDER = /\b(logo|logos|icon|icons|wordmark|button|banner|placeholder|no image|image (?:not )?available|coming soon|clip ?art|clipart|emoji|favicon|signature|coat of arms|blank map|location map|locator map|flag of|seal of)\b/i;

export function unusableCheck(c: Candidate, concept: VisualConcept, ctx: GlobalContext): CheckResult {
  if (c.provider === 'generated') return { factor: 1 };
  const m = c.title.match(PLACEHOLDER)?.[0]?.toLowerCase();
  if (m) {
    const allowedMap = (m === 'location map' || m === 'locator map' || m === 'blank map') && (concept.type === 'map' || concept.type === 'comparison_map');
    const allowedSeal = m === 'seal of' && (concept.type === 'document' || roleOf(concept) === 'record');
    const allowedLogo = (m === 'logo' || m === 'wordmark') && ctx.niche === 'business';
    if (!allowedMap && !allowedSeal && !allowedLogo) return { reject: `Unusable as a full-screen visual (${m})` };
  }
  if (c.kind === 'image' && c.width && c.height) {
    const r = c.width / c.height;
    if (r > 4.5 || r < 0.25) return { reject: `Unusable shape (${c.width}×${c.height})` };
  }
  return { factor: 1 };
}

/** Rejects photos taken far away from the place the narration is about. */
export function locationCheck(c: Candidate, concept: VisualConcept, ctx: GlobalContext): CheckResult {
  if (!concept.place || !c.coords) return { factor: 1 };
  const pe = ctx.entities.find((e) => normalizeKey(e.name) === normalizeKey(concept.place!));
  const g = lookupGazetteer(concept.place);
  const target = pe?.coords ?? (g ? { lat: g.lat, lon: g.lon } : undefined);
  if (!target) return { factor: 1 };
  const d = geoKm(c.coords, target);
  // States/regions are large; cities and buildings are not.
  const limit = g ? (g.kind === 'us_state' ? 700 : 1500) : /country|continent|region|state|province/i.test(pe?.description ?? '') ? 2500 : 120;
  if (d > limit) return { reject: `Photographed about ${Math.round(d)} km from ${concept.place}` };
  return { factor: 1 };
}
