import type { Candidate, Entity, GlobalContext, GraphicSpec, SearchPass, SegmentPlan, Settings, UserPrefs, VisualCategory, VisualConcept } from '../types';
import type { MediaProvider, ProviderContext } from '../providers/types';
import { commonsFileCandidate } from '../providers/wikimedia';
import { acceptThreshold, scoreCandidate } from '../rank/score';
import { depthProfile, targetWidth } from '../settings';
import { normalizeMediaUrl } from '../dedupe/hash';
import { isHostBlocked } from '../http';
import { truncate } from '../nlp/text';
import { conceptCategory, pickCategories, roleOf, varietyPenalty } from '../nlp/story';
import { conceptPrefAdjust, isSourceRejected } from '../prefs';

export interface ResearchState {
  recent: Candidate[];
  /** Subjects of graphics already generated (avoid repeating the same graphic). */
  recentGraphics?: string[];
  usedIds: Set<string>;
  usedUrls: Set<string>;
  duplicatesRejected: number;
  /** Categories of the actual picks so far (newest last), for variety control. */
  recentCats?: VisualCategory[][];
}

/** Records what was finally used for a timestamp (call after download/fallback decisions). */
export function recordPick(state: ResearchState, concept: VisualConcept | undefined, c?: Candidate) {
  if (!concept) return;
  state.recentCats = [...(state.recentCats ?? []), pickCategories(concept, c)].slice(-40);
  if (c && c.provider !== 'generated') {
    state.recent.push(c);
    state.usedIds.add(c.id);
    if (c.mediaUrl) state.usedUrls.add(normalizeMediaUrl(c.mediaUrl));
  }
}

export interface ResearchDeps {
  providers: MediaProvider[];
  pctx: ProviderContext;
  settings: Settings;
  context: GlobalContext;
  entities: Map<string, Entity>;
  signal?: AbortSignal;
  log?: (level: 'info' | 'warn', msg: string) => void;
  onSubject?: (subject: string) => void;
  prefs?: UserPrefs;
  /** Candidates the user rejected for this timestamp. */
  excludeIds?: Set<string>;
  /** Override the per-timestamp time budget (ms). */
  budgetMs?: number;
}

export interface ResearchResult {
  concept?: VisualConcept;
  /** Eligible candidates in preference order (primary first). */
  ranked: Candidate[];
  /** Relevant candidates that are not eligible for automatic download (manual review). */
  review: Candidate[];
  passesRun: SearchPass[];
  graphic?: GraphicSpec;
  missingReason?: string;
}

const PROVIDER_FAIL = new Map<string, number>();

function providersFor(pass: SearchPass, kind: 'image' | 'video', concept: VisualConcept, deps: ResearchDeps): MediaProvider[] {
  const { settings, pctx } = deps;
  const stockOk = !['portrait', 'document', 'archival_photo', 'archival_video'].includes(concept.type);
  const order: Record<string, string[]> = {
    exact: ['wikimedia', 'openverse', 'loc', 'archive', 'nasa', 'pexels', 'pixabay'],
    expanded: ['wikimedia', 'openverse', 'loc', 'archive', 'nasa'],
    archival: ['loc', 'archive', 'wikimedia', 'nasa'],
    contextual: ['wikimedia', 'pexels', 'pixabay', 'archive', 'openverse'],
  };
  if (settings.visualPreference === 'archives_first') order.exact = ['loc', 'archive', 'wikimedia', 'openverse', 'nasa', 'pexels', 'pixabay'];
  return (order[pass] ?? [])
    .map((id) => deps.providers.find((p) => p.id === id))
    .filter((p): p is MediaProvider => !!p)
    .filter((p) => settings.providers[p.id] !== false && p.available(pctx) && p.kinds.includes(kind))
    .filter((p) => stockOk || (p.id !== 'pexels' && p.id !== 'pixabay'))
    .filter((p) => !p.relevant || p.relevant(`${concept.subject} ${concept.queries.exact.join(' ')}`, pctx))
    .filter((p) => !isSourceRejected(deps.prefs, p.id))
    .filter((p) => (PROVIDER_FAIL.get(p.id) ?? 0) < 6) // circuit breaker for a failing source
    .filter((p) => !isHostBlocked(hostOf(p.id)));
}

function hostOf(id: string): string {
  return (
    { wikimedia: 'commons.wikimedia.org', openverse: 'api.openverse.org', loc: 'www.loc.gov', archive: 'archive.org', nasa: 'images-api.nasa.gov', pexels: 'api.pexels.com', pixabay: 'pixabay.com' } as Record<string, string>
  )[id] ?? id;
}

function kindsFor(concept: VisualConcept, settings: Settings): ('image' | 'video')[] {
  if (settings.visualPreference === 'images_only') return ['image'];
  if (settings.visualPreference === 'videos_only') return ['video'];
  if (['portrait', 'document', 'map', 'illustration'].includes(concept.type)) return ['image'];
  if (concept.type === 'archival_video' || concept.type === 'video') return ['video', 'image'];
  if (settings.visualPreference === 'prefer_videos') return ['video', 'image'];
  return ['image', 'video'];
}

function queriesFor(concept: VisualConcept, pass: SearchPass, max: number): string[] {
  const q = pass === 'exact' ? concept.queries.exact : pass === 'expanded' ? concept.queries.expanded : pass === 'archival' ? concept.queries.archival : pass === 'contextual' ? concept.queries.contextual : [];
  return q.slice(0, max);
}

export async function researchSegment(plan: SegmentPlan, segmentDuration: number | null, deps: ResearchDeps, state: ResearchState): Promise<ResearchResult> {
  const { settings, context } = deps;
  const depth = depthProfile(settings.searchDepth);
  const tw = targetWidth(settings.imageQuality);
  const passesRun: SearchPass[] = [];
  const review: Candidate[] = [];
  // Re-order the plan's ideas with what was actually picked so far (variety) and the user's preferences.
  const concepts = orderConcepts(plan.concepts, state, deps.prefs).slice(0, Math.max(depth.conceptsToTry, 1));
  const seenQueries = new Set<string>();
  // Per-timestamp time budget: a slow or throttled source must not stall a long project.
  const budgetMs = deps.budgetMs ?? SEGMENT_BUDGET_MS[settings.searchDepth];
  const started = Date.now();
  const remaining = () => budgetMs - (Date.now() - started);

  for (const concept of concepts) {
    if (deps.signal?.aborted) break;
    if (remaining() <= 0 && !concept.graphic) {
      deps.log?.('warn', `Search time budget used up; skipping “${concept.subject}”`);
      continue;
    }
    deps.onSubject?.(concept.subject);

    // Tailored graphics (comparison maps, timelines, charts, comparison cards) are generated from verified data.
    if (concept.graphic && state.recentGraphics?.slice(-4).includes(concept.subjectKey)) continue;
    // Generated data cards wait while a comparably strong real-media idea is still untried.
    if (concept.graphic && roleOf(concept) === 'data' && concepts.some((o) => !o.graphic && (o.adjusted ?? o.score) >= (concept.adjusted ?? concept.score) - 0.2 && concepts.indexOf(o) > concepts.indexOf(concept))) continue;
    if (concept.graphic && concept.graphic.kind !== 'locator_map' && concept.graphic.kind !== 'stat_card') {
      state.recentGraphics = [...(state.recentGraphics ?? []), concept.subjectKey];
      if (!passesRun.includes('generated')) passesRun.push('generated');
      return { concept, ranked: [], review, passesRun, graphic: concept.graphic };
    }

    const pool = new Map<string, Candidate>();
    const sc = { context, settings, segmentDuration, recent: state.recent, usedIds: state.usedIds, entities: deps.entities, prefs: deps.prefs, recentCats: state.recentCats, excludeIds: deps.excludeIds, narration: plan.contextText };
    const add = (cands: Candidate[]) => {
      for (const c of cands) {
        if (pool.has(c.id)) continue;
        const nu = c.mediaUrl ? normalizeMediaUrl(c.mediaUrl) : '';
        // Same work already used under another file (e.g. two scans of one print).
        const tk = titleKey(c.title);
        const sameWork = tk.length > 12 && state.recent.some((r) => titleKey(r.title) === tk);
        if (state.usedIds.has(c.id) || (nu && state.usedUrls.has(nu)) || sameWork) {
          state.duplicatesRejected++;
          continue;
        }
        pool.set(c.id, scoreCandidate(c, concept, sc));
      }
    };

    // Direct, verified image from the entity's Wikidata item (e.g. a person's portrait).
    for (const key of concept.entities) {
      const e = deps.entities.get(key);
      if (e?.imageFile && (e.matchConfidence ?? 0) >= 0.6 && ['portrait', 'location', 'archival_photo'].includes(concept.type) && concept.subjectKey === e.key) {
        try {
          const c = await commonsFileCandidate(e.imageFile, tw, e.name);
          if (c) add([c]);
        } catch (err) {
          deps.log?.('warn', `Wikidata image lookup failed for ${e.name}: ${String(err)}`);
        }
      }
    }

    const graphicFallbackLocator = concept.graphic?.kind === 'locator_map';
    const passes = depth.passes.filter((p) => p !== 'generated') as SearchPass[];
    if (settings.visualPreference === 'archives_first') passes.sort((a, b) => (a === 'archival' ? -1 : b === 'archival' ? 1 : 0));
    if (graphicFallbackLocator) {
      // Look for an existing locator map before drawing one.
      concept.queries.exact = [`${concept.graphic!.kind === 'locator_map' ? (concept.graphic as any).places[0].name : concept.subject} locator map`];
      concept.queries.expanded = [`${(concept.graphic as any).places[0].name} location map`];
      concept.queries.archival = [];
      concept.queries.contextual = [];
    }

    for (const pass of passes) {
      if (deps.signal?.aborted || remaining() <= 0) break;
      const queries = queriesFor(concept, pass, depth.maxQueriesPerPass).filter((q) => !seenQueries.has(`${pass}:${q}`));
      if (!queries.length) continue;
      passesRun.push(pass);
      const tasks: Promise<void>[] = [];
      for (const q of queries) {
        seenQueries.add(`${pass}:${q}`);
        for (const kind of kindsFor(concept, settings)) {
          for (const p of providersFor(pass, kind, concept, deps)) {
            // Openverse has a low anonymous quota: only use it when Commons was thin.
            if (p.id === 'openverse' && pool.size >= 6 && pass !== 'expanded') continue;
            tasks.push(
              p
                .search({ query: q, kind, limit: depth.perQuery, pass, targetWidth: tw, signal: deps.signal }, deps.pctx)
                .then((r) => {
                  PROVIDER_FAIL.set(p.id, 0);
                  add(r);
                })
                .catch((err) => {
                  if ((err as Error)?.name === 'AbortError') return;
                  PROVIDER_FAIL.set(p.id, (PROVIDER_FAIL.get(p.id) ?? 0) + 1);
                  deps.log?.('warn', `${p.name} search failed for “${q}”: ${String((err as Error)?.message ?? err)}`);
                }),
            );
          }
        }
      }
      // Wait for this pass's searches, but never beyond the timestamp's remaining budget.
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([Promise.all(tasks), new Promise<void>((r) => (timer = setTimeout(r, Math.max(15_000, remaining()))))]);
      clearTimeout(timer);

      // Verify detailed rights for the strongest unverified candidates (e.g. Library of Congress items).
      const top = [...pool.values()].filter((c) => !c.rejectReason).sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 4);
      for (const c of top) {
        const p = deps.providers.find((x) => x.id === c.provider);
        if (p?.verifyRights && c.rights.status === 'unknown') {
          try {
            await p.verifyRights(c, deps.pctx);
            pool.set(c.id, scoreCandidate(c, concept, sc));
          } catch {
            /* rights stay unknown → not auto-downloaded */
          }
        }
      }

      const ranked = rank(pool);
      const best = ranked.eligible[0];
      if (best && (best.score ?? 0) >= acceptThreshold(pass)) {
        return finish(concept, ranked, review, passesRun);
      }
    }
    const ranked = rank(pool);
    // Accept a weaker-but-relevant eligible result before moving on to the next concept.
    if (ranked.eligible[0] && (ranked.eligible[0].score ?? 0) >= 0.45 && (ranked.eligible[0].scoreBreakdown?.semantic ?? 0) >= 0.35) return finish(concept, ranked, review, passesRun);
    for (const r of ranked.reviewOnly.slice(0, 3)) if (!review.some((x) => x.id === r.id)) review.push(r);
    if (graphicFallbackLocator && settings.generateGraphics) {
      passesRun.push('generated');
      return { concept, ranked: [], review, passesRun, graphic: concept.graphic };
    }
  }

  // Pass 5: generated informational graphic when one is supported by stated data.
  const g = plan.concepts.find((c) => c.graphic && !state.recentGraphics?.slice(-4).includes(c.subjectKey));
  if (g && settings.generateGraphics && settings.visualPreference !== 'videos_only') {
    passesRun.push('generated');
    state.recentGraphics = [...(state.recentGraphics ?? []), g.subjectKey];
    return { concept: g, ranked: [], review, passesRun, graphic: g.graphic };
  }
  // Pass 6: typographic title card built only from the narration's own words (never invented data).
  if (settings.generateGraphics && settings.visualPreference !== 'videos_only' && settings.downloadMode !== 'research_links') {
    const base = plan.concepts[0];
    if (base) {
      passesRun.push('generated');
      const quote = truncate(plan.contextText.replace(/\s+/g, ' ').trim(), 190);
      const graphic: GraphicSpec = { kind: 'title_card', heading: context.mainTopic, subject: base.subject, quote };
      return {
        concept: { ...base, type: 'title_card', graphic, rationale: `No eligible licensed media matched “${base.subject}”; generated a text card from the narration.` },
        ranked: [],
        review,
        passesRun,
        graphic,
        missingReason: undefined,
      };
    }
  }
  // Pass 7: unresolved — flagged for manual review.
  return {
    concept: plan.concepts[0],
    ranked: [],
    review,
    passesRun,
    missingReason: review.length ? 'Relevant media found only with unclear or restrictive rights — see review links' : 'No sufficiently relevant, eligible media found in the enabled sources',
  };
}

function titleKey(t: string): string {
  return t
    .toLowerCase()
    .replace(/\(\d+\)|\b\d{6,}\b|[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 48);
}

/** Plan order adjusted by actual variety so far and by the user's preferences (stable for ties). */
export function orderConcepts(concepts: VisualConcept[], state: Pick<ResearchState, 'recentCats'>, prefs?: UserPrefs): VisualConcept[] {
  const recent = state.recentCats ?? [];
  return concepts
    .map((c, i) => {
      const cat = conceptCategory(c);
      const base = c.adjusted ?? c.score;
      const s = base - varietyPenalty([cat], recent) * (c.score >= 0.85 ? 0.2 : 0.5) + conceptPrefAdjust(prefs, cat);
      return { c, s, i };
    })
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.c);
}

const SEGMENT_BUDGET_MS: Record<Settings['searchDepth'], number> = { fast: 45_000, balanced: 120_000, deep: 240_000, maximum: 480_000 };

function rank(pool: Map<string, Candidate>) {
  const all = [...pool.values()].filter((c) => !c.rejectReason).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  return { eligible: all.filter((c) => c.eligible), reviewOnly: all.filter((c) => !c.eligible && (c.score ?? 0) >= 0.45) };
}

function finish(concept: VisualConcept, ranked: ReturnType<typeof rank>, review: Candidate[], passesRun: SearchPass[]): ResearchResult {
  for (const r of ranked.reviewOnly.slice(0, 5)) if (!review.some((x) => x.id === r.id)) review.push(r);
  return { concept, ranked: ranked.eligible.slice(0, 12), review, passesRun };
}
