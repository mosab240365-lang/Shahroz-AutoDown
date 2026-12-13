// Automatic visual gap recovery: after the main pass, timestamps that ended with no licensed media
// (a text card or nothing) get a second, broader search: images used in the Wikipedia articles of the
// story's people/places/organisations, ideas from neighbouring timestamps in the same scene, and
// period-specific context ("New York 1880s").
import type { Candidate, Entity, SegmentPlan, VisualConcept, VisualType } from '../types';
import { articleMedia } from '../knowledge/wikipedia';
import { commonsFilesCandidates } from '../providers/wikimedia';
import { acceptThreshold, scoreCandidate } from '../rank/score';
import { contentTerms, normalizeKey, uniq } from '../nlp/text';
import { periodLabel, periodStart, roleOf } from '../nlp/story';
import { targetWidth } from '../settings';
import { normalizeMediaUrl } from '../dedupe/hash';
import { researchSegment, type ResearchDeps, type ResearchResult, type ResearchState } from './research';

const ARTICLE_CACHE = new Map<string, Promise<Candidate[]>>();

function typeForEntity(e: Entity): VisualType {
  if (e.kind === 'person') return 'portrait';
  if (e.kind === 'place') return 'location';
  if (e.kind === 'event') return 'archival_photo';
  return 'archival_photo';
}

function articleConcept(e: Entity, plan: SegmentPlan): VisualConcept {
  const type = typeForEntity(e);
  const base = plan.concepts[0];
  return {
    type,
    role: e.kind === 'event' ? 'event' : undefined,
    subject: e.name,
    subjectKey: normalizeKey(e.name),
    rationale: `Gap recovery: an image from the Wikipedia article about ${e.name}.`,
    entities: [e.key],
    requiredTerms: [],
    terms: uniq([...contentTerms(`${e.name} ${e.description ?? ''}`), ...(base?.terms ?? []).slice(0, 10)]),
    place: e.kind === 'place' ? e.name : base?.place,
    year: base?.year,
    period: base?.period,
    queries: { exact: [], expanded: [], archival: [], contextual: [] },
    score: 0.6,
    source: 'rules',
  };
}

async function articleCandidates(title: string, tw: number, signal?: AbortSignal): Promise<Candidate[]> {
  const key = `${title}|${tw}`;
  let p = ARTICLE_CACHE.get(key);
  if (!p) {
    p = (async () => {
      const media = await articleMedia(title);
      return commonsFilesCandidates(
        media.map((m) => ({ file: m.file, caption: m.caption, origin: `Wikipedia article “${title}”${m.lead ? ' (lead image)' : ''}` })),
        tw,
        title,
        signal,
      );
    })();
    ARTICLE_CACHE.set(key, p);
    p.catch(() => ARTICLE_CACHE.delete(key));
  }
  return p;
}

export interface RecoveryInput {
  plan: SegmentPlan;
  segmentDuration: number | null;
  /** All plans of the project (to borrow ideas from neighbours in the same scene). */
  plans: SegmentPlan[];
}

/** Returns a result with eligible candidates, or null when recovery found nothing usable. */
export async function recoverSegment(input: RecoveryInput, deps: ResearchDeps, state: ResearchState): Promise<ResearchResult | null> {
  const { plan, plans } = input;
  const { context, settings } = deps;
  const tw = targetWidth(settings.imageQuality);
  const story = plan.story;

  // 1. Images from the Wikipedia articles of the entities this timestamp is about.
  const keys = uniq([...(story?.people ?? []), ...plan.entities, ...plan.resolvedEntities, story?.focus ?? '', normalizeKey(context.mainTopic)]).filter(Boolean);
  const ents = keys.map((k) => deps.entities.get(k)).filter((e): e is Entity => !!e && !!(e.wikipediaTitle || normalizeKey(e.name) === normalizeKey(context.mainTopic)));
  const pool: Candidate[] = [];
  const conceptFor = new Map<string, VisualConcept>();
  for (const e of ents.slice(0, 4)) {
    if (deps.signal?.aborted) break;
    const title = e.wikipediaTitle ?? context.topicWikipedia;
    if (!title) continue;
    let cands: Candidate[] = [];
    try {
      cands = await articleCandidates(title, tw, deps.signal);
    } catch (err) {
      deps.log?.('warn', `Wikipedia article images unavailable for ${title}: ${String((err as Error)?.message ?? err)}`);
      continue;
    }
    const concept = articleConcept(e, plan);
    const sc = { context, settings, segmentDuration: input.segmentDuration, recent: state.recent, usedIds: state.usedIds, entities: deps.entities, prefs: deps.prefs, recentCats: state.recentCats, excludeIds: deps.excludeIds, narration: plan.contextText };
    for (const c of cands) {
      if (state.usedIds.has(c.id) || (c.mediaUrl && state.usedUrls.has(normalizeMediaUrl(c.mediaUrl)))) continue;
      const scored = scoreCandidate(c, concept, sc);
      if (!scored.rejectReason && scored.eligible) {
        pool.push({ ...scored, query: `Wikipedia: ${title}` });
        conceptFor.set(scored.id, concept);
      }
    }
    const best = pool.sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
    if (best && (best.score ?? 0) >= acceptThreshold('expanded')) {
      return { concept: { ...concept, rationale: `${concept.rationale} ${best.origin ?? ''}`.trim() }, ranked: pool.slice(0, 8), review: [], passesRun: ['expanded'] };
    }
  }

  // 2. Ideas from neighbouring timestamps in the same scene, and period-specific context.
  const neighbours = plans.filter((p) => p !== plan && p.story && story && p.story.sceneId === story.sceneId).flatMap((p) => p.concepts.slice(1, 4));
  const extra: VisualConcept[] = [];
  const label = periodLabel(story?.period);
  const start = periodStart(story?.period);
  if (story?.place && start !== undefined && start > 1800) {
    const decade = `${Math.floor(start / 10) * 10}s`;
    extra.push({
      type: 'location',
      role: 'establishing',
      subject: `${story.place} ${decade}`,
      subjectKey: normalizeKey(`${story.place} ${decade}`),
      rationale: `Gap recovery: period view of ${story.place} (${label}).`,
      entities: [],
      requiredTerms: [],
      requiredAny: [story.place],
      terms: contentTerms(`${story.place} ${decade} ${plan.contextText}`).slice(0, 14),
      place: story.place,
      year: start,
      period: story.period,
      queries: { exact: [`${story.place} ${start}`], expanded: [`${story.place} ${decade}`], archival: [`${story.place} ${decade}`], contextual: [] },
      score: 0.5,
      source: 'rules',
    });
  }
  const candidates = [...plan.concepts.filter((c) => !c.graphic), ...neighbours.filter((c) => !c.graphic), ...extra]
    .filter((c, i, arr) => arr.findIndex((d) => d.subjectKey === c.subjectKey) === i)
    .map((c) => ({ ...c, period: story?.period ?? c.period, role: roleOf(c) }));
  if (!candidates.length) return null;
  const r = await researchSegment(
    { ...plan, concepts: candidates },
    input.segmentDuration,
    { ...deps, settings: { ...settings, searchDepth: settings.searchDepth === 'fast' ? 'balanced' : 'deep', generateGraphics: false }, budgetMs: deps.budgetMs ?? 150_000 },
    { ...state, recentGraphics: [] },
  );
  if (r.ranked.length && !r.graphic) return r;
  if (pool.length) {
    // Weaker article image still beats a text card when it is clearly about the subject.
    const best = pool[0];
    if ((best.score ?? 0) >= 0.42) return { concept: conceptFor.get(best.id), ranked: pool.slice(0, 8), review: [], passesRun: ['expanded'] };
  }
  return null;
}

/** True when a timestamp should go through gap recovery. */
export function needsRecovery(seg: { status: string; userLocked?: boolean; selected?: Candidate; concept?: VisualConcept }): boolean {
  if (seg.userLocked) return false;
  if (seg.status === 'missing' || seg.status === 'error') return true;
  return seg.selected?.provider === 'generated' && seg.concept?.type === 'title_card';
}
