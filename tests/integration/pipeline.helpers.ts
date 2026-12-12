import { parseScript } from '../../src/shared/parser/timestamps';
import { buildGlobalContext } from '../../src/shared/nlp/context';
import { planSegments } from '../../src/shared/nlp/planner';
import { resolveEntity } from '../../src/shared/knowledge/wikidata';
import { wikipediaSummary } from '../../src/shared/knowledge/wikipedia';
import { researchSegment, type ResearchState } from '../../src/shared/engine/research';
import { PROVIDERS } from '../../src/shared/providers/registry';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import type { Settings } from '../../src/shared/types';

export async function runPipeline(title: string, script: string, overrides: Partial<Settings> = {}, limit = 999) {
  const settings: Settings = { ...DEFAULT_SETTINGS, ...overrides };
  const parse = parseScript(script);
  const { context, stream } = await buildGlobalContext(title, parse, { resolveEntity, topicSummary: wikipediaSummary }, { maxLookups: 10 });
  const plans = planSegments({ segments: parse.segments, stream, context, settings });
  const entities = new Map(context.entities.map((e) => [e.key, e]));
  const state: ResearchState = { recent: [], usedIds: new Set(), usedUrls: new Set(), duplicatesRejected: 0 };
  const results = [];
  for (const plan of plans.slice(0, limit)) {
    const seg = parse.segments[plan.segmentIndex];
    const r = await researchSegment(plan, seg.duration, { providers: PROVIDERS, pctx: { keys: {}, niche: context.niche }, settings, context, entities, log: (l, m) => console.log(`  [${l}] ${m}`) }, state);
    const pick = r.ranked[0];
    if (pick) { state.recent.push(pick); state.usedIds.add(pick.id); }
    results.push({ seg, plan, r });
  }
  return { parse, context, results, state };
}
