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
    // Context shots for an old period must be period imagery; only a place that still stands may be shown as it is today.
    if (role !== 'establishing' && role !== 'geography' && end < 1950) return { reject: `Modern image (${year}) for a ${label} passage` };
    return { factor: role === 'establishing' ? 0.82 : 0.75, note };
  }
  if (start !== undefined && year < start - 40 && (role === 'event' || role === 'record')) return { factor: 0.6, note: `Image from ${year} predates the ${label} passage` };
  // A much older picture (a 19th-century engraving for a 2001 passage) misleads as much as a modern one.
  if (start !== undefined && year < start - 50 && role !== 'person' && role !== 'geography') return { reject: `Image from ${year} is far older than the ${label} passage` };
  return { factor: 1 };
}

// ---------------------------------------------------------------- people

const NOT_DEPICTED_REL =
  '(?:grave|graves|tomb|tombstone|headstone|house|home|residence|birthplace|childhood home|statue|bust|memorial|monument|plaque|marker|funeral|signature|autograph|son|daughter|wife|husband|mother|father|brother|sister|widow|grandson|granddaughter|car|office|street|avenue|school|library|award|book|album|cover|papers|collection|estate|portrait painting|mural)';

// Things named after a person ("John A. Roebling Suspension Bridge", "Emily Warren Roebling plaque").
const NAMED_AFTER = '(?:\\s+[\\p{L}.&-]+){0,3}?\\s+(?:plant|factory|mill|mills|works|company|co|corporation|inc|sons|mine|shop|store|hotel|bridge|building|hall|plaque|statue|bust|memorial|monument|marker|house|home|residence|school|high school|university|college|library|museum|street|avenue|road|park|square|center|centre|airport|station|stadium|award|prize|medal|foundation|institute|courthouse|grave|tomb|headstone|cemetery|signature|autograph|papers|collection|estate|ship)\\b';
// Titles that describe an object, not a photograph of a person.
const NON_PORTRAIT = /\b(map|maps|diagram|plan|plans|chart|blueprint|patent|letter|letters|document|registration card|draft card|card|certificate|newspaper|page|cover|stamp|coin|banknote|logo|signature|autograph|drawing of|sketch of|plaque|statue|bust|grave|tomb|headstone|house|residence|bridge|building|ship|car|book|manuscript|deed|ticket|poster|caricature|cartoon|plant|factory|mill|abandoned|ruins|racer|automobile)\b/i;
const PORTRAIT_WORDS = /\b(portrait|photo(?:graph)?|picture|headshot|head shot|close-?up|in \d{4}|c\.\s?\d{4}|circa|with his|with her|crew|speaking|smiling|seated|standing|posing)\b/i;

/** "P.T. Barnum" and "P. T. Barnum" are the same name. */
function normInitials(s: string): string {
  return s.replace(/\b(\p{Lu})\.\s?(?=\p{Lu})/gu, '$1. ');
}

function escapeRx(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Regex source for a name that tolerates missing dots after initials ("John A Roebling"). */
function nameRx(n: string): string {
  return escapeRx(n).replace(/(\b\p{Lu})\\\./gu, '$1\\.?');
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
  const fullNames = [name, ...(person?.aliases ?? []).filter((a) => a.trim().split(/\s+/).length >= 2)].map(normInitials);
  const caption = normInitials(`${c.title} ${c.description}`);
  const title = normInitials(c.title);
  // "Statue of X", "X's grave", "son of X": the name is there but the person is not shown.
  for (const n of fullNames) {
    const rel = new RegExp(`\\b${NOT_DEPICTED_REL}\\s+(?:of|for)\\s+(?:the\\s+)?${nameRx(n)}`, 'iu');
    const poss = new RegExp(`${nameRx(n)}(?:'s|’s)\\s+${NOT_DEPICTED_REL}\\b`, 'iu');
    if (rel.test(caption) || poss.test(caption)) return { reject: `Mentions ${name} but shows something else (grave, statue, relative or property)` };
    if (new RegExp(`${nameRx(n)}${NAMED_AFTER}`, 'iu').test(title)) return { reject: `${name} is in the title, but the file shows something named after them` };
    // "Washington A. Roebling II", "John Smith Jr.": a different person with the same name.
    const gen = new RegExp(`${nameRx(n)},?\\s+(II|III|IV|Jr\\.?|Sr\\.?|Junior|Senior)\\b`, 'u').exec(title);
    if (gen && !new RegExp(`\\b${escapeRx(gen[1])}`).test(name)) return { reject: `Shows ${n} ${gen[1]}, a different person with the same name` };
    // "Buzz Aldrin by Neil Armstrong": the name is the photographer, not the subject.
    const occurrences = [...title.matchAll(new RegExp(`(\\S+\\s+)?${nameRx(n)}`, 'giu'))];
    if (occurrences.length && occurrences.every((m) => /^(?:by|from|photographer|credit)\s+$/i.test(m[1] ?? ''))) return { reject: `${name} took or supplied the photo; it shows someone else` };
  }
  // A map, card, letter or object connected with the person is not a picture of them.
  if (NON_PORTRAIT.test(title) && !PORTRAIT_WORDS.test(title.replace(new RegExp(fullNames.map(nameRx).join('|'), 'giu'), ''))) {
    return { reject: `Shows an object connected with ${name} (${title.match(NON_PORTRAIT)?.[0]}), not ${name}` };
  }
  const reversed = fullNames.map((n) => {
    const parts = n.split(/\s+/);
    return parts.length >= 2 ? `${parts[parts.length - 1]}, ${parts.slice(0, -1).join(' ')}` : '';
  });
  // Strong names carry the person's own surname. An alias without it (a maiden name such as "Emily Warren"
  // for Emily Warren Roebling) matches other people too, so it never identifies anyone on its own.
  const canonical = normInitials(name);
  const surname = canonical.split(/\s+/).slice(-1)[0].toLowerCase();
  const strongNames = fullNames.filter((n) => n === canonical || n.toLowerCase().split(/\s+/).includes(surname));
  const weakNames = fullNames.filter((n) => !strongNames.includes(n));
  const captionHit = strongNames.some((n) => mentionsAsEntity(caption, n, known)) || reversed.some((r, i) => r && strongNames.includes(fullNames[i]) && caption.toLowerCase().includes(r.toLowerCase()));
  const weakHit = !captionHit && weakNames.find((n) => mentionsAsEntity(caption, n, known));
  // Commons categories about the person, not about their works ("Washington Roebling" yes,
  // "Bridges by Washington Roebling" / "Washington Roebling Bridge" no).
  const category = c.tags.find((t) => strongNames.some((n) => normalizeKey(t) === normalizeKey(n) || /^(?:in|at|with|during)\b|^\d{4}$/.test(normalizeKey(t).slice(normalizeKey(n).length + 1)) && normalizeKey(t).startsWith(`${normalizeKey(n)} `)));
  // A one-word name ("Columbia", "Moses") can't be verified from a caption: only the entity's own image counts.
  if (fullNames.every((n) => n.trim().split(/\s+/).length < 2)) return { reject: `${name} is a single name; only a verified Wikidata image can identify them` };
  if (!captionHit && !category && weakHit) return { reject: `Caption names “${weakHit}”, which is not enough to identify ${name}` };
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
  const crimeStory = ctx.niche === 'true_crime';
  if (concept.type === 'portrait' || crimeStory || PORTRAIT_HINT.test(`${c.title} ${c.description}`) || titleIsName) {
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
  // Vector drawings (flags, emblems, icons, diagrams) are not photographs of places, people or events.
  const role = roleOf(concept);
  if (c.drawing && (role === 'establishing' || role === 'person' || role === 'event')) return { reject: 'Vector drawing (emblem, icon or diagram), not a photograph' };
  if (c.kind === 'image' && c.width && c.height) {
    const r = c.width / c.height;
    if (r > 4.5 || r < 0.25) return { reject: `Unusable shape (${c.width}×${c.height})` };
  }
  return { factor: 1 };
}

// Imagery of tragedies is never used as generic B-roll; only when the narration is about that event.
const SENSITIVE = /\b(september 11|sept\.? 11|9\/11|ground zero|world trade center (?:attack|collapse|site|ruins)|terror(?:ist)? attacks?|holocaust|genocide|massacre|mass shooting|bombing victims|casualt(?:y|ies)|corpses?|dead bod(?:y|ies)|funeral|memorial service|vigil|wreckage|september 1[1-9],? 2001)\b/i;

export function sensitiveCheck(c: Candidate, concept: VisualConcept, narration: string): CheckResult {
  if (c.provider === 'generated') return { factor: 1 };
  const m = `${c.title} ${c.description} ${c.tags.join(' ')}`.match(SENSITIVE)?.[0];
  if (!m) return { factor: 1 };
  const words = m.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !/^\d+$/.test(w));
  const about = words.some((w) => narration.toLowerCase().includes(w)) || SENSITIVE.test(`${narration} ${concept.subject}`);
  return about ? { factor: 1 } : { reject: `Shows a tragedy (${m}) that the narration is not about` };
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
