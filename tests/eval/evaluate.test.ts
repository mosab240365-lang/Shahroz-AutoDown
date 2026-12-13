// Live evaluation on real scripts. Runs the research pipeline of a source tree (EVAL_ROOT, default: this
// repository) and measures editorial quality with the same yardsticks for every version:
//   NODE_USE_ENV_PROXY=1 EVAL_LABEL=new npx vitest run tests/eval --testTimeout=7200000
// Results are written to eval/results-<label>.json. HTTP responses are cached on disk (EVAL_CACHE) so two
// versions see identical source data for identical queries.
import { it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { periodCheck, sensitiveCheck, unrelatedPersonCheck, verifyPerson } from '../../src/shared/rank/checks';
import { conceptCategory, periodEnd } from '../../src/shared/nlp/story';
import { parseScript } from '../../src/shared/parser/timestamps';
import { buildGlobalContext } from '../../src/shared/nlp/context';
import { planSegments } from '../../src/shared/nlp/planner';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import type { Candidate, Entity, GlobalContext, VisualConcept } from '../../src/shared/types';
import { UBN_SCRIPT, UBN_TITLE } from '../fixtures/ubn';
import * as F from '../fixtures/scripts';

const ROOT = resolve(process.env.EVAL_ROOT ?? process.cwd());
const LABEL = process.env.EVAL_LABEL ?? 'new';
const CACHE = resolve(process.env.EVAL_CACHE ?? join(process.cwd(), '.eval-cache'));
const OUT = resolve(process.cwd(), 'eval');
const ONLY = process.env.EVAL_ONLY;

const SCRIPTS = [
  { id: 'ubn', title: UBN_TITLE, script: UBN_SCRIPT },
  { id: 'bridge', title: F.BRIDGE_TITLE, script: F.BRIDGE_SCRIPT },
  { id: 'marshall', title: F.MARSHALL_TITLE, script: F.MARSHALL_SCRIPT },
  { id: 'apollo', title: F.APOLLO_TITLE, script: F.APOLLO_SCRIPT },
].filter((s) => !ONLY || ONLY.split(',').includes(s.id));

class FileCache {
  constructor(private dir: string) {
    mkdirSync(dir, { recursive: true });
  }
  private file(k: string) {
    return join(this.dir, `${createHash('sha1').update(k).digest('hex')}.json`);
  }
  async get(k: string) {
    const f = this.file(k);
    return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : undefined;
  }
  async set(k: string, v: unknown) {
    writeFileSync(this.file(k), JSON.stringify(v));
  }
}

type Row = {
  ts: string;
  narration: string;
  concept: string;
  conceptType: string;
  category: string;
  kind: 'media' | 'graphic' | 'title_card' | 'missing';
  provider?: string;
  title?: string;
  license?: string;
  year?: number;
  score?: number;
  verification?: string;
  periodNote?: string;
  origin?: string;
  recovered?: boolean;
  thumb?: string;
  page?: string;
  periodViolation?: string;
  unverifiedPerson?: string;
  unrelatedPerson?: string;
  sensitive?: string;
};

function measure(rows: Row[]) {
  const media = rows.filter((r) => r.kind === 'media');
  let maxRun = 1;
  let run = 1;
  let adjacentRepeats = 0;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].category === rows[i - 1].category) {
      run++;
      adjacentRepeats++;
    } else run = 1;
    maxRun = Math.max(maxRun, run);
  }
  const ids = media.map((r) => r.page);
  const titles = media.map((r) => (r.title ?? '').toLowerCase().replace(/\(\d+\)|[^a-z0-9]+/g, ' ').trim().slice(0, 48));
  return {
    timestamps: rows.length,
    licensedMedia: media.length,
    generatedGraphics: rows.filter((r) => r.kind === 'graphic').length,
    textCards: rows.filter((r) => r.kind === 'title_card').length,
    missing: rows.filter((r) => r.kind === 'missing').length,
    recovered: rows.filter((r) => r.recovered).length,
    distinctCategories: new Set(rows.map((r) => r.category)).size,
    adjacentSameCategory: adjacentRepeats,
    longestSameCategoryRun: maxRun,
    periodViolations: rows.filter((r) => r.periodViolation).length,
    unverifiedPortraits: rows.filter((r) => r.unverifiedPerson).length,
    unrelatedPeople: rows.filter((r) => r.unrelatedPerson).length,
    duplicateMedia: ids.length - new Set(ids).size,
    sameWorkTwice: titles.length - new Set(titles).size,
    tragedyImageryMisused: rows.filter((r) => r.sensitive).length,
    portraitsVerified: rows.filter((r) => r.verification).length,
    modernViewsLabelled: rows.filter((r) => r.periodNote).length,
  };
}

it('live evaluation on real scripts', async () => {
  const http = await import(`${ROOT}/src/shared/http.ts`);
  http.setHttpCache(new FileCache(CACHE));
  const { runPipeline } = await import(`${ROOT}/tests/integration/pipeline.helpers.ts`);
  mkdirSync(OUT, { recursive: true });
  const all: Record<string, { seconds: number; metrics: ReturnType<typeof measure>; rows: Row[] }> = {};
  for (const sc of SCRIPTS) {
    const t0 = Date.now();
    const { results, context } = (await runPipeline(sc.title, sc.script)) as { results: any[]; context: GlobalContext };
    // Story periods for scoring come from one planner (offline) so every version is judged identically.
    const parse0 = parseScript(sc.script);
    const off = await buildGlobalContext(sc.title, parse0, null, { maxLookups: 0 });
    const refPlans = planSegments({ segments: parse0.segments, stream: off.stream, context: off.context, settings: DEFAULT_SETTINGS });
    const ents = new Map<string, Entity>(context.entities.map((e) => [e.key, e]));
    const known = new Set<string>(context.entities.flatMap((e) => [e.name, ...e.aliases]).flatMap((n) => n.toLowerCase().split(/[^\p{L}\p{N}'’-]+/u)).filter(Boolean));
    const rows: Row[] = results.map(({ seg, plan, r, recovered }) => {
      const concept: VisualConcept | undefined = r.concept;
      const pick: Candidate | undefined = r.graphic ? undefined : r.ranked?.[0];
      const kind: Row['kind'] = r.graphic ? (r.graphic.kind === 'title_card' ? 'title_card' : 'graphic') : pick ? 'media' : 'missing';
      const category = kind === 'title_card' ? 'title_card' : concept ? conceptCategory(concept) : 'none';
      const row: Row = {
        ts: seg.timestamp,
        narration: seg.text,
        concept: concept?.subject ?? '',
        conceptType: concept?.type ?? '',
        category,
        kind,
        provider: pick?.provider,
        title: pick?.title,
        license: pick?.rights?.license,
        year: pick?.year,
        score: pick?.score,
        verification: pick?.verification?.detail,
        periodNote: pick?.periodNote,
        origin: pick?.origin,
        recovered,
        thumb: pick?.thumbnailUrl,
        page: pick?.sourcePageUrl,
      };
      if (pick && concept) {
        // The same yardsticks for every version: would the upgraded checks object to this pick?
        const period = refPlans[seg.index]?.story?.period;
        const role = concept.type === 'archival_photo' || concept.type === 'document' ? { ...concept, role: concept.role ?? (concept.type === 'document' ? 'record' : concept.role) } : concept;
        if (period && periodEnd(period) !== undefined) {
          const pc = periodCheck(pick, role as VisualConcept, period);
          if ('reject' in pc) row.periodViolation = pc.reject;
        }
        if (concept.type === 'portrait') {
          const person = concept.entities.map((k) => ents.get(k)).find((e) => e?.kind === 'person');
          const v = verifyPerson(pick, concept, person, known);
          if ('reject' in v) row.unverifiedPerson = v.reject;
        }
        const u = unrelatedPersonCheck(pick, concept, context);
        if ('reject' in u) row.unrelatedPerson = u.reject;
        const t = sensitiveCheck(pick, concept, plan.contextText);
        if ('reject' in t) row.sensitive = t.reject;
      }
      return row;
    });
    const seconds = Math.round((Date.now() - t0) / 1000);
    all[sc.id] = { seconds, metrics: measure(rows), rows };
    console.log(`\n### ${LABEL} · ${sc.title} (${seconds}s)`);
    console.table(rows.map((r) => ({ ts: r.ts, cat: r.category, concept: r.concept.slice(0, 40), pick: (r.title ?? r.kind).slice(0, 50), src: r.provider ?? '', flags: [r.periodViolation && 'PERIOD', r.unverifiedPerson && 'UNVERIFIED', r.unrelatedPerson && 'UNRELATED', r.sensitive && 'TRAGEDY', r.recovered && 'recovered'].filter(Boolean).join(',') })));
    console.log(JSON.stringify(all[sc.id].metrics));
    writeFileSync(join(OUT, `results-${LABEL}.json`), JSON.stringify(all, null, 1));
  }
}, 7_200_000);
