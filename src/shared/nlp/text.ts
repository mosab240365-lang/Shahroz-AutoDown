// Lightweight text utilities used by the free (no-AI) research engine.

export const STOPWORDS = new Set(
  `a about above after again against all almost also although always am among an and another any anyone anything are aren't around as at back be became because become becomes been before being below between both but by came can cannot could couldn't did didn't do does doesn't doing don't done down during each either else enough even ever every few first for from further get gets getting give given gives go goes going gone got had hadn't has hasn't have haven't having he he'd he'll he's her here here's hers herself him himself his how how's however i i'd i'll i'm i've if in into is isn't it it's its itself just know known last least less let let's like made make makes many may me might more most much must mustn't my myself near need never new next no nor not nothing now of off often on once one only onto or other others ought our ours ourselves out over own per perhaps put rather really said same say says see seen shall shan't she she'd she'll she's should shouldn't since so some something soon still such take than that that's the their theirs them themselves then there there's these they they'd they'll they're they've thing things this those though through thus to together too toward towards under until up upon us use used very via was wasn't way we we'd we'll we're we've well went were weren't what what's whatever when when's where where's whether which while who who's whom whose why why's will with within without won't would wouldn't yet you you'd you'll you're you've your yours yourself yourselves called named added took told asked began got went came gave set kept left later today yesterday tomorrow year years time times day days so-called around within across including`.split(
    /\s+/,
  ),
);

/** Words that carry no visual meaning on their own and must never be searched alone. */
export const VISUALLY_EMPTY = new Set(
  `line name names way thing things part kind sort lot bit fact case point side end start reason question answer story moment idea order orders term terms result results number numbers place group groups people person man men woman women member members associate associates someone anyone everyone nobody rest sense matter problem issue issues word words guide report reports level role type types form version deal job work world life thing`.split(
    /\s+/,
  ),
);

export const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

export const SENTENCE_STARTERS = new Set(
  `in on at so and but or then these this that those they their there it its he she his her we our you your if when while after before because as by for from with what who why how which where a an the some many most all both each every no yes once now later today one two three after during since though although however meanwhile still yet instead also just even only`.split(
    /\s+/,
  ),
);

export function normalizeKey(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’]s\b/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function stem(word: string): string {
  let w = word.toLowerCase().replace(/['’]s$/, '');
  if (w.length > 4 && w.endsWith('ies')) w = w.slice(0, -3) + 'y';
  else if (w.length > 4 && /(ches|shes|sses|xes)$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) w = w.slice(0, -1);
  return w;
}

export function tokenize(text: string): string[] {
  return (text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).map((t) =>
    t.replace(/['’]s$/, ''),
  );
}

export function contentTerms(text: string): string[] {
  return tokenize(text)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t) && !/^\d+$/.test(t))
    .map(stem);
}

export interface Sentence {
  start: number;
  end: number;
  text: string;
}

const ABBREV = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Mt|Ft|Gen|Col|Lt|Sgt|Capt|Gov|Sen|Rep|Rev|vs|etc|Inc|Ltd|Co|Corp|No|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|U\.S|U\.K|D\.C|a\.m|p\.m|e\.g|i\.e)\.$/i;

/** Sentence splitter that keeps character offsets into the source text. */
export function splitSentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  let start = 0;
  const re = /[.!?]+["'”’)\]]*(?=\s+|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    const before = text.slice(Math.max(0, m.index - 6), m.index + 1);
    if (m[0] === '.' && ABBREV.test(before)) continue;
    // Single capital initial like "J." in "John F. Kennedy"
    if (m[0] === '.' && /(?:^|\s)[A-Z]\.$/.test(text.slice(Math.max(0, m.index - 2), m.index + 1))) continue;
    const seg = text.slice(start, end);
    if (seg.trim()) out.push({ start: start + (seg.length - seg.trimStart().length), end, text: seg.trim() });
    start = end;
  }
  if (start < text.length && text.slice(start).trim()) {
    const seg = text.slice(start);
    out.push({ start: start + (seg.length - seg.trimStart().length), end: text.length, text: seg.trim() });
  }
  return out;
}

export function extractYears(text: string): number[] {
  const years: number[] = [];
  for (const m of text.matchAll(/\b(1[0-9]{3}|20[0-9]{2})s?\b/g)) {
    const y = Number(m[1]);
    if (y >= 1000 && y <= 2100) years.push(y);
  }
  for (const m of text.matchAll(/\b(\d{1,4})\s*(BC|BCE|B\.C\.)/gi)) years.push(-Number(m[1]));
  return years;
}

export function uniq<T>(arr: T[]): T[] {
  return Array.from(new Set(arr));
}

export function titleCase(s: string): string {
  return s.replace(/\b([a-z])/g, (c) => c.toUpperCase());
}

export function truncate(s: string, n: number): string {
  if (s.length <= n) return s;
  const cut = s.slice(0, n - 1);
  const sp = cut.lastIndexOf(' ');
  // Prefer a word boundary so captions never end mid-word.
  return (sp > n * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.\-–—]+$/u, '') + '…';
}

/**
 * True when `phrase` appears as a mention of the intended entity, not as part of a different
 * capitalised name: "Bloods" in "the Bloods" or "West Coast Bloods" (known words) counts, but not
 * in "Blue Bloods" (a TV series). `known` holds lower-case words of the script's own entities.
 */
const GEO_SUFFIX = /^(beach|island|islands|heights|valley|county|hills|springs|lake|falls|village|township|bay|ridge|creek|plains|junction|borough|parish)$/i;

export function mentionsAsEntity(text: string, phrase: string, known: Set<string>): boolean {
  const p = phrase.trim().toLowerCase();
  if (!p || !containsPhrase(text, phrase)) return false;
  const lower = text.toLowerCase();
  let idx = lower.indexOf(p);
  let sawBoundedOccurrence = false;
  while (idx >= 0) {
    const before = idx === 0 ? '' : text[idx - 1];
    const after = text[idx + p.length] ?? '';
    if (!/[\p{L}\p{N}]/u.test(before) && !/[\p{L}\p{N}]/u.test(after)) {
      sawBoundedOccurrence = true;
      // A following geographic word makes it another place: "Manhattan Beach" is not Manhattan.
      const next = /^\s+([\p{L}]+)/u.exec(text.slice(idx + p.length, idx + p.length + 30));
      if (next && GEO_SUFFIX.test(next[1]) && !known.has(next[1].toLowerCase())) {
        idx = lower.indexOf(p, idx + 1);
        continue;
      }
      const prev = /([\p{L}][\p{L}'’-]*)\s+$/u.exec(text.slice(Math.max(0, idx - 40), idx));
      if (!prev || !/^\p{Lu}/u.test(prev[1])) return true;
      const w = prev[1].toLowerCase();
      if (known.has(w) || STOPWORDS.has(w)) return true;
    }
    idx = lower.indexOf(p, idx + 1);
  }
  // Matched only after normalisation (punctuation, accents): accept.
  return !sawBoundedOccurrence;
}

/** Weighted overlap of query terms found in a document (0-1). */
export function termOverlap(queryTerms: { term: string; weight: number }[], docText: string): number {
  if (!queryTerms.length) return 0;
  const doc = new Set(contentTerms(docText));
  let total = 0;
  let hit = 0;
  for (const q of queryTerms) {
    total += q.weight;
    if (doc.has(q.term)) hit += q.weight;
  }
  return total ? hit / total : 0;
}

export function containsPhrase(haystack: string, phrase: string): boolean {
  const h = ` ${normalizeKey(haystack)} `;
  const p = normalizeKey(phrase);
  return p.length > 0 && h.includes(` ${p} `);
}
