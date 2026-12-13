import type { NicheId } from '../types';
import { tokenize, stem } from './text';

interface NicheProfile {
  id: NicheId;
  label: string;
  keywords: string[];
  /** Search refinements that suit this niche. */
  locationSuffixes: string[];
  archivalBias: number; // 0-1: preference for archival sources
  stockPenalty: number; // 0-1: how much generic stock footage is penalized
  avoidPeoplePhotosForContext: boolean;
}

export const NICHES: NicheProfile[] = [
  {
    id: 'true_crime',
    label: 'True crime & gang history',
    keywords:
      'gang gangs crime criminal murder killed killing police detective prosecutor prosecutors indictment indicted racketeering rico trial court courthouse jury judge sentence sentenced prison jail inmate inmates convicted conviction arrest arrested fbi dea cartel mafia mob drug drugs heist robbery homicide victim suspect bloods crips set sets street federal charge charges investigation informant'.split(
        ' ',
      ),
    locationSuffixes: ['street', 'neighborhood', 'skyline'],
    archivalBias: 0.6,
    stockPenalty: 0.5,
    avoidPeoplePhotosForContext: true,
  },
  {
    id: 'biblical',
    label: 'Biblical documentary',
    keywords:
      'god lord bible biblical jesus christ moses abraham israel israelites jerusalem temple prophet prophets apostle apostles gospel testament genesis exodus egypt pharaoh king david solomon babylon canaan sinai jordan galilee nazareth bethlehem scripture psalm disciples covenant ark sacrifice priest priests heaven angel angels'.split(
        ' ',
      ),
    locationSuffixes: ['ancient', 'archaeological site', 'landscape'],
    archivalBias: 0.7,
    stockPenalty: 0.6,
    avoidPeoplePhotosForContext: false,
  },
  {
    id: 'history',
    label: 'History documentary',
    keywords:
      'war wars empire emperor king queen kingdom dynasty revolution battle battles army soldiers century centuries ancient medieval colonial treaty independence president historical history civilization invasion conquest siege rebellion monarchy republic world war born died founded built engineer construction opened decision civil rights justice nominated appointed'.split(
        ' ',
      ),
    locationSuffixes: ['historical', 'old photograph'],
    archivalBias: 0.8,
    stockPenalty: 0.6,
    avoidPeoplePhotosForContext: false,
  },
  {
    id: 'hiphop',
    label: 'Hip-hop documentary',
    keywords:
      'rap rapper rappers hip hop album albums mixtape label record records studio beef diss verse track tracks producer platinum grammy tour concert artist artists song songs music bars lyrics'.split(
        ' ',
      ),
    locationSuffixes: ['street', 'neighborhood'],
    archivalBias: 0.4,
    stockPenalty: 0.3,
    avoidPeoplePhotosForContext: true,
  },
  {
    id: 'business',
    label: 'Business & finance',
    keywords:
      'company companies founder founded ceo startup business revenue profit profits billion million market markets stock shares investor investors brand product products sales acquisition merger bankrupt bankruptcy headquarters industry economy economic finance financial bank banks'.split(
        ' ',
      ),
    locationSuffixes: ['headquarters', 'office'],
    archivalBias: 0.3,
    stockPenalty: 0.2,
    avoidPeoplePhotosForContext: false,
  },
  {
    id: 'science',
    label: 'Science & space',
    keywords:
      'space nasa rocket orbit planet planets star stars galaxy universe astronaut astronauts moon mars telescope scientist scientists research experiment physics chemistry biology cell cells atom atoms molecule energy climate species evolution dna quantum spacecraft satellite'.split(
        ' ',
      ),
    locationSuffixes: ['research', 'laboratory'],
    archivalBias: 0.4,
    stockPenalty: 0.2,
    avoidPeoplePhotosForContext: false,
  },
  {
    id: 'travel',
    label: 'Travel & geography',
    keywords:
      'travel city cities country countries island islands mountain mountains river rivers ocean sea beach desert forest landscape landmark capital region border culture tourist tourists village coast valley lake'.split(
        ' ',
      ),
    locationSuffixes: ['aerial', 'landmark', 'skyline'],
    archivalBias: 0.1,
    stockPenalty: 0,
    avoidPeoplePhotosForContext: false,
  },
  {
    id: 'general',
    label: 'General',
    keywords: [],
    locationSuffixes: [],
    archivalBias: 0.4,
    stockPenalty: 0.2,
    avoidPeoplePhotosForContext: false,
  },
];

export function nicheProfile(id: NicheId): NicheProfile {
  return NICHES.find((n) => n.id === id) ?? NICHES[NICHES.length - 1];
}

export function classifyNiche(title: string, script: string): { niche: NicheId; scores: Record<string, number> } {
  const titleTokens = tokenize(title).map(stem);
  const tokens = tokenize(script).map(stem);
  const counts = new Map<string, number>();
  for (const t of tokens) counts.set(t, (counts.get(t) ?? 0) + 1);
  const scores: Record<string, number> = {};
  let best: NicheId = 'general';
  let bestScore = 0;
  for (const n of NICHES) {
    if (n.id === 'general') continue;
    const kw = new Set(n.keywords.map(stem));
    let s = 0;
    for (const k of kw) s += Math.min(5, counts.get(k) ?? 0);
    for (const t of titleTokens) if (kw.has(t)) s += 4;
    // Courts and judges appear in legal history and biographies too: true crime needs actual crime words.
    if (n.id === 'true_crime') {
      const core = ['gang', 'crime', 'criminal', 'murder', 'kill', 'police', 'prison', 'drug', 'robberi', 'homicid', 'mafia', 'cartel', 'mob', 'heist', 'victim', 'suspect', 'racket', 'blood', 'crip'].map(stem);
      const coreCount = core.reduce((a, k) => a + (counts.get(k) ?? 0), 0) + titleTokens.filter((t) => core.includes(t)).length * 2;
      if (coreCount < 2) s *= 0.3;
    }
    const norm = s / Math.sqrt(Math.max(50, tokens.length) / 50);
    scores[n.id] = Number(norm.toFixed(2));
    if (norm > bestScore) {
      bestScore = norm;
      best = n.id;
    }
  }
  if (bestScore < 2) best = 'general';
  return { niche: best, scores };
}

const TONES: [string, string[]][] = [
  ['dark / investigative', ['murder', 'killed', 'violence', 'crime', 'gang', 'death', 'prison', 'indictment', 'war', 'blood']],
  ['reverent / spiritual', ['god', 'lord', 'faith', 'prayer', 'holy', 'sacred', 'prophet']],
  ['inspirational', ['success', 'dream', 'achieve', 'built', 'founded', 'triumph', 'record']],
  ['educational', ['because', 'means', 'defined', 'process', 'explain', 'science', 'research']],
];

export function detectTone(script: string): string {
  const t = new Set(tokenize(script));
  let best = 'neutral documentary';
  let bestN = 1;
  for (const [tone, words] of TONES) {
    const n = words.filter((w) => t.has(w)).length;
    if (n > bestN) {
      bestN = n;
      best = tone;
    }
  }
  return best;
}
