import { parseScript } from '../../src/shared/parser/timestamps';
import { buildGlobalContext } from '../../src/shared/nlp/context';
import { planSegments } from '../../src/shared/nlp/planner';
import { resolveEntity } from '../../src/shared/knowledge/wikidata';
import { wikipediaSummary } from '../../src/shared/knowledge/wikipedia';
import { recordPick, researchSegment, type ResearchDeps, type ResearchResult, type ResearchState } from '../../src/shared/engine/research';
import { recoverSegment } from '../../src/shared/engine/recovery';
import { PROVIDERS } from '../../src/shared/providers/registry';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import type { Settings, UserPrefs } from '../../src/shared/types';

/**
 * Node version of the engine's research flow (no downloads): plan the whole script, research every
 * timestamp in order with variety tracking, then run automatic gap recovery on text cards / gaps.
 */
export async function runPipeline(title: string, script: string, overrides: Partial<Settings> = {}, limit = 999, prefs?: UserPrefs) {
  const settings: Settings = { ...DEFAULT_SETTINGS, ...overrides };
  const parse = parseScript(script);
  const { context, stream } = await buildGlobalContext(title, parse, { resolveEntity, topicSummary: wikipediaSummary }, { maxLookups: 12 });
  const plans = planSegments({ segments: parse.segments, stream, context, settings });
  const entities = new Map(context.entities.map((e) => [e.key, e]));
  const state: ResearchState = { recent: [], usedIds: new Set(), usedUrls: new Set(), duplicatesRejected: 0, recentCats: [] };
  const deps: ResearchDeps = { providers: PROVIDERS, pctx: { keys: {}, niche: context.niche }, settings, context, entities, prefs, log: (l, m) => console.log(`  [${l}] ${m}`) };
  const results: { seg: (typeof parse.segments)[number]; plan: (typeof plans)[number]; r: ResearchResult; recovered?: boolean }[] = [];
  for (const plan of plans.slice(0, limit)) {
    const seg = parse.segments[plan.segmentIndex];
    const r = await researchSegment(plan, seg.duration, deps, state);
    const pick = r.graphic ? undefined : r.ranked[0];
    recordPick(state, r.graphic?.kind === 'title_card' ? { ...r.concept!, type: 'title_card' } : r.concept, pick);
    results.push({ seg, plan, r });
  }
  // Gap recovery, as the engine does after the main pass.
  for (const res of results) {
    const isGap = res.r.graphic?.kind === 'title_card' || (!res.r.graphic && !res.r.ranked.length);
    if (!isGap) continue;
    const rec = await recoverSegment({ plan: res.plan, segmentDuration: res.seg.duration, plans }, deps, state);
    if (rec?.ranked.length) {
      res.r = rec;
      res.recovered = true;
      recordPick(state, rec.concept, rec.ranked[0]);
    }
  }
  return { parse, context, results, state };
}
