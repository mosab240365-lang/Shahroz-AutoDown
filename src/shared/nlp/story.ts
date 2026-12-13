// Story-level understanding shared by the planner, the ranker and gap recovery:
// historical periods (with carry-forward), scenes (runs of timestamps about the same subject),
// editorial roles and visual categories.
import type { Candidate, StoryPeriod, VisualCategory, VisualConcept, VisualRole, VisualType } from '../types';

export const CURRENT_YEAR = 2026;

const WORD_DECADES: Record<string, number> = { twenties: 20, thirties: 30, forties: 40, fifties: 50, sixties: 60, seventies: 70, eighties: 80, nineties: 90 };
const PRESENT = /\b(today|nowadays|currently|modern[- ]day|present[- ]day|these days|in recent years|right now|as of now)\b/i;

/**
 * Extracts the historical period a passage talks about: years ("In May 2001"), decades ("the 1980s",
 * "the late seventies", "the '90s"), centuries ("19th century", "the 1800s") and BC years.
 */
export function extractPeriod(text: string): StoryPeriod | undefined {
  const spans: { from: number; to: number; year?: number; label: string; at: number }[] = [];
  for (const m of text.matchAll(/\b(early|mid|late)?[- ]?(1[0-9]|20)([0-9])0s\b/gi)) {
    const base = Number(`${m[2]}${m[3]}0`);
    const q = (m[1] ?? '').toLowerCase();
    const from = q === 'late' ? base + 6 : q === 'mid' ? base + 3 : base;
    const to = q === 'early' ? base + 4 : q === 'mid' ? base + 7 : base + 9;
    // "the 1800s" is a century, "the 1980s" a decade
    if (m[3] === '0' && m[2] !== '20' && /00s/.test(m[0]) && !q) spans.push({ from: base, to: base + 99, label: m[0], at: m.index ?? 0 });
    else spans.push({ from, to, label: m[0].trim(), at: m.index ?? 0 });
  }
  for (const m of text.matchAll(/\b(?:the\s+)?(early|mid|late)?[- ]?(?:'|’)(\d)0s\b/gi)) {
    const d = Number(m[2]) * 10;
    const base = (d <= (CURRENT_YEAR % 100) ? 2000 : 1900) + d;
    spans.push({ from: base, to: base + 9, label: m[0].trim(), at: m.index ?? 0 });
  }
  for (const m of text.matchAll(/\b(?:the\s+)?(early|mid|late)?[- ]?(twenties|thirties|forties|fifties|sixties|seventies|eighties|nineties)\b/gi)) {
    const base = 1900 + WORD_DECADES[m[2].toLowerCase()];
    const q = (m[1] ?? '').toLowerCase();
    spans.push({ from: q === 'late' ? base + 6 : base, to: q === 'early' ? base + 4 : base + 9, label: m[0].trim(), at: m.index ?? 0 });
  }
  for (const m of text.matchAll(/\b(early|mid|late)?[- ]?(\d{1,2})(?:st|nd|rd|th) century\b/gi)) {
    const c = Number(m[2]);
    const base = (c - 1) * 100;
    const q = (m[1] ?? '').toLowerCase();
    spans.push({ from: q === 'late' ? base + 66 : q === 'mid' ? base + 33 : base, to: q === 'early' ? base + 33 : q === 'mid' ? base + 66 : base + 99, label: m[0].trim(), at: m.index ?? 0 });
  }
  for (const m of text.matchAll(/\b(1[0-9]{3}|20[0-9]{2})\b(?!s)/g)) {
    const y = Number(m[1]);
    if (y > CURRENT_YEAR + 5) continue;
    // Skip numbers that are clearly not years ("1500 members", "$2000")
    const after = text.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 14);
    const before = text.slice(Math.max(0, (m.index ?? 0) - 2), m.index ?? 0);
    if (/^\s*(members|people|men|women|soldiers|troops|dollars|miles|feet|meters|kilometers|pounds|tons|copies|units)\b/i.test(after) || /[$£€]/.test(before)) continue;
    spans.push({ from: y, to: y, year: y, label: m[1], at: m.index ?? 0 });
  }
  for (const m of text.matchAll(/\b(\d{1,4})\s*(BC|BCE|B\.C\.)/gi)) spans.push({ from: -Number(m[1]), to: -Number(m[1]), year: -Number(m[1]), label: m[0], at: m.index ?? 0 });
  if (!spans.length) {
    if (PRESENT.test(text)) return { year: CURRENT_YEAR, from: CURRENT_YEAR - 3, to: CURRENT_YEAR, source: 'present', label: 'present day' };
    return undefined;
  }
  spans.sort((a, b) => a.at - b.at);
  const from = Math.min(...spans.map((s) => s.from));
  const to = Math.max(...spans.map((s) => s.to));
  const firstYear = spans.find((s) => s.year !== undefined)?.year;
  return { year: firstYear, from, to, source: 'segment', label: spans.map((s) => s.label).join(', ') };
}

export function periodLabel(p: StoryPeriod | undefined): string {
  if (!p || p.source === 'none') return '';
  if (p.source === 'present') return 'present day';
  if (p.year !== undefined && (p.from === undefined || p.from === p.to)) return p.year < 0 ? `${-p.year} BC` : String(p.year);
  if (p.from !== undefined && p.to !== undefined) return p.from === p.to ? String(p.from) : `${p.from}–${p.to}`;
  return p.label ?? '';
}

/** End year of a period, for "is this image newer than the story?" checks. */
export function periodEnd(p: StoryPeriod | undefined): number | undefined {
  if (!p || p.source === 'none') return undefined;
  return p.to ?? p.year;
}
export function periodStart(p: StoryPeriod | undefined): number | undefined {
  if (!p || p.source === 'none') return undefined;
  return p.from ?? p.year;
}

// ---------------------------------------------------------------- roles & categories

const ROLE_BY_TYPE: Record<VisualType, VisualRole> = {
  location: 'establishing',
  building: 'establishing',
  portrait: 'person',
  document: 'record',
  archival_photo: 'record',
  map: 'geography',
  comparison_map: 'geography',
  photo: 'event',
  video: 'event',
  archival_video: 'event',
  illustration: 'context',
  timeline: 'data',
  chart: 'data',
  comparison: 'data',
  stat_card: 'data',
  title_card: 'card',
  contextual: 'context',
};

export function roleOf(c: Pick<VisualConcept, 'type' | 'role'>): VisualRole {
  return c.role ?? ROLE_BY_TYPE[c.type] ?? 'context';
}

/**
 * The editor's default order for several timestamps about the same subject:
 * establish the place, show the person, show the record, give geographic context, then event footage.
 */
export const ROLE_LADDER: VisualRole[] = ['establishing', 'person', 'record', 'geography', 'event'];

export function conceptCategory(c: Pick<VisualConcept, 'type'>): VisualCategory {
  switch (c.type) {
    case 'portrait':
      return 'portrait';
    case 'location':
    case 'building':
      return 'place';
    case 'map':
    case 'comparison_map':
      return 'map';
    case 'document':
      return 'document';
    case 'archival_photo':
      return 'archival';
    case 'photo':
    case 'video':
    case 'archival_video':
      return 'event';
    case 'timeline':
    case 'chart':
    case 'comparison':
    case 'stat_card':
      return 'graphic';
    case 'title_card':
      return 'title_card';
    default:
      return 'contextual';
  }
}

/** All categories a concrete pick belongs to (concept category plus video/stock where relevant). */
export function pickCategories(concept: Pick<VisualConcept, 'type'>, c?: Pick<Candidate, 'kind' | 'provider'>): VisualCategory[] {
  const out: VisualCategory[] = [conceptCategory(concept)];
  if (c?.kind === 'video') out.push('video');
  if (c && (c.provider === 'pexels' || c.provider === 'pixabay')) out.push('stock');
  return out;
}

/** Maximum share of the last {@link VARIETY_WINDOW} picks one category should take. */
export const VARIETY_QUOTA: Partial<Record<VisualCategory, number>> = {
  portrait: 0.34,
  place: 0.34,
  map: 0.2,
  document: 0.25,
  archival: 0.34,
  graphic: 0.25,
  title_card: 0.15,
  contextual: 0.34,
  stock: 0.25,
  event: 0.4,
};
export const VARIETY_WINDOW = 8;

/** Penalty (0..0.5) for choosing `cats` given recent picks (newest last). */
export function varietyPenalty(cats: VisualCategory[], recent: VisualCategory[][]): number {
  const win = recent.slice(-VARIETY_WINDOW);
  let p = 0;
  for (const cat of cats) {
    const n = win.filter((r) => r.includes(cat)).length;
    const quota = VARIETY_QUOTA[cat];
    // Only once the category is already in use, and measured against the full window so a short
    // project is not punished for using a category twice.
    if (quota !== undefined && n >= 1 && (n + 1) / VARIETY_WINDOW > quota) {
      // Grows with every use beyond the quota, so heavy repetition is overcome even for named subjects.
      const allowed = Math.max(1, Math.floor(quota * VARIETY_WINDOW));
      p += 0.15 + 0.1 * Math.max(0, n + 1 - allowed);
    }
    if (recent.length && recent[recent.length - 1].includes(cat) && cat !== 'video') p += 0.12;
  }
  return Math.min(0.6, p);
}

export const CATEGORY_LABELS: Record<VisualCategory, string> = {
  portrait: 'Portraits of people',
  place: 'Places & buildings',
  map: 'Maps',
  document: 'Documents & records',
  archival: 'Archival photos',
  event: 'Event photos & footage',
  graphic: 'Data graphics (charts, timelines)',
  title_card: 'Text cards',
  contextual: 'Contextual / B-roll',
  video: 'Video clips',
  stock: 'Stock photos & footage',
};
