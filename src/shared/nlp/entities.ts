import nlp from 'compromise';
import type { Entity, EntityKind, ParsedSegment } from '../types';
import { MONTHS, SENTENCE_STARTERS, STOPWORDS, normalizeKey, splitSentences } from './text';
import { lookupGazetteer } from './gazetteer';

export interface NarrationStream {
  text: string;
  /** [start, end) offsets of each segment's narration within `text`. */
  offsets: [number, number][];
}

/** Joins segment narration into one continuous text so sentences that cross timestamps stay whole. */
export function buildStream(segments: Pick<ParsedSegment, 'text'>[]): NarrationStream {
  let text = '';
  const offsets: [number, number][] = [];
  for (const s of segments) {
    if (text) text += ' ';
    const clean = s.text.replace(/\s+/g, ' ');
    offsets.push([text.length, text.length + clean.length]);
    text += clean;
  }
  return { text, offsets };
}

export function segmentAt(offsets: [number, number][], pos: number): number {
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pos < offsets[mid][0]) hi = mid - 1;
    else if (pos >= offsets[mid][1] + 1) lo = mid + 1;
    else return mid;
  }
  return Math.max(0, Math.min(offsets.length - 1, lo));
}

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const ORG_WORDS =
  /\b(nation|center|centre|council|department|agency|bureau|company|corporation|corp|inc|ltd|group|association|party|union|church|university|college|institute|office|court|police|army|navy|force|forces|records|entertainment|bank|club|society|foundation|commission|committee|ministry|service|services|administration|federation|league|empire|kingdom|republic|brotherhood|family|crew|cartel|mafia|syndicate|gang|posse)\b/i;
const PLACE_WORDS = /\b(street|avenue|park|county|city|island|river|mountain|mount|lake|valley|bay|harbor|harbour|square|bridge|coast|beach|hills|heights|village|borough|desert|sea|ocean|gulf|canyon)\b/i;

function cleanPhrase(p: string): string {
  return p
    .replace(/[.,;:!?"“”()\[\]]+$/g, '')
    .replace(/^[.,;:!?"“”()\[\]]+/g, '')
    .replace(/['’]s$/i, '')
    .replace(/^(the|a|an)\s+/i, '')
    .trim();
}

interface RawMention {
  name: string;
  pos: number;
  hint: EntityKind;
}

/**
 * Finds named entities with no network access: compromise NLP tags combined with a
 * capitalisation chunker that is aware of sentence-initial words.
 */
export function extractEntities(stream: NarrationStream, title: string): Entity[] {
  const text = stream.text;
  const doc = nlp(text);
  const people = new Set<string>((doc.people().out('array') as string[]).map((s) => normalizeKey(cleanPhrase(s))));
  const places = new Set<string>((doc.places().out('array') as string[]).map((s) => normalizeKey(cleanPhrase(s))));
  const orgs = new Set<string>((doc.organizations().out('array') as string[]).map((s) => normalizeKey(cleanPhrase(s))));
  const lowerText = ` ${text.toLowerCase()} `;
  const sentenceStarts = new Set(splitSentences(text).map((s) => s.start));

  const mentions: RawMention[] = [];
  const W = String.raw`[\p{Lu}](?:[\p{L}\p{M}'’\-]|\.(?=\p{Lu}))*`;
  const chunk = new RegExp(String.raw`(?<![\p{L}\p{N}])${W}(?:[ \t]+(?:(?:of|de|del|la|le|du|von|van|bin|ibn|al|da|di)[ \t]+)?${W})*`, 'gu');
  for (const m of text.matchAll(chunk)) {
    let phrase = m[0];
    let pos = m.index ?? 0;
    // Drop leading sentence starters ("These New York Bloods" → "New York Bloods").
    let words = phrase.split(/\s+/);
    while (words.length && SENTENCE_STARTERS.has(words[0].toLowerCase().replace(/[^a-z]/g, ''))) {
      pos += words[0].length + 1;
      words = words.slice(1);
    }
    phrase = cleanPhrase(words.join(' '));
    if (!phrase || phrase.length < 2) continue;
    const key = normalizeKey(phrase);
    if (!key || STOPWORDS.has(key) || MONTHS.includes(key) || WEEKDAYS.includes(key) || key === 'i') continue;
    if (/^\d/.test(key)) continue;
    const isSentenceStart = sentenceStarts.has(pos) || /[.!?]["'”’]?\s*$/.test(text.slice(Math.max(0, pos - 3), pos));
    if (isSentenceStart && words.length === 1) {
      // A capitalised first word that also appears in lowercase elsewhere is a common noun.
      const lw = key;
      if (lowerText.includes(` ${lw} `) && text.indexOf(lw) !== -1 && new RegExp(`(^|[^\\p{L}])${lw}([^\\p{L}]|$)`, 'u').test(text)) continue;
      if (!people.has(key) && !places.has(key) && !orgs.has(key) && !lookupGazetteer(phrase)) continue;
    }
    // Remove month prefixes such as "May" in "May Manhattan"
    let hint: EntityKind = 'unknown';
    if (people.has(key)) hint = 'person';
    else if (orgs.has(key) || ORG_WORDS.test(phrase)) hint = 'organization';
    else if (places.has(key) || lookupGazetteer(phrase) || PLACE_WORDS.test(phrase)) hint = 'place';
    else if (/^[\p{Lu}][\p{Ll}]+s$/u.test(phrase) && !lowerText.includes(` ${key} `)) hint = 'organization'; // Bloods, Crips, Israelites
    mentions.push({ name: phrase, pos, hint });

    // Split "<Place> <Group>" compounds such as "New York Bloods" into the place as well.
    const parts = phrase.split(/\s+/);
    for (let n = parts.length - 1; n >= 1; n--) {
      const prefix = parts.slice(0, n).join(' ');
      const pk = normalizeKey(prefix);
      if (places.has(pk) || lookupGazetteer(prefix)) {
        mentions.push({ name: prefix, pos, hint: 'place' });
        const rest0 = parts.slice(n).join(' ');
        if ((hint === 'place' || hint === 'unknown') && /^[\p{Lu}][\p{Ll}]+s$/u.test(rest0)) mentions[mentions.length - 2].hint = 'organization';
        const rest = parts.slice(n).join(' ');
        if (rest && /^[\p{Lu}]/u.test(rest) && normalizeKey(rest) !== pk) mentions.push({ name: rest, pos: pos + prefix.length + 1, hint: /s$/.test(rest) ? 'organization' : 'unknown' });
        break;
      }
    }
  }

  // Merge into entities
  const byKey = new Map<string, Entity>();
  const titleKey = ` ${normalizeKey(title)} `;
  for (const mn of mentions) {
    const key = normalizeKey(mn.name);
    const seg = segmentAt(stream.offsets, mn.pos);
    let e = byKey.get(key);
    if (!e) {
      e = { key, name: mn.name, kind: mn.hint, mentions: 0, firstSegment: seg, segments: [], aliases: [] };
      byKey.set(key, e);
    }
    e.mentions++;
    if (!e.segments.includes(seg)) e.segments.push(seg);
    if (e.kind === 'unknown' && mn.hint !== 'unknown') e.kind = mn.hint;
  }

  // Surname-only mentions ("Portee") become aliases of the full person entity.
  const persons = [...byKey.values()].filter((e) => e.kind === 'person' && e.key.includes(' '));
  for (const e of [...byKey.values()]) {
    if (e.key.includes(' ')) continue;
    const owner = persons.find((p) => p.key.split(' ').slice(-1)[0] === e.key || p.key.split(' ')[0] === e.key);
    if (owner && owner !== e) {
      owner.mentions += e.mentions;
      owner.aliases.push(e.name);
      for (const s of e.segments) if (!owner.segments.includes(s)) owner.segments.push(s);
      byKey.delete(e.key);
    }
  }

  const list = [...byKey.values()];
  for (const e of list) {
    e.segments.sort((a, b) => a - b);
    if (titleKey.includes(` ${e.key} `)) e.mentions += 3; // title subjects are central
  }
  return list.sort((a, b) => b.mentions - a.mentions || a.firstSegment - b.firstSegment);
}
