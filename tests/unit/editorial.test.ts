import { describe, expect, it } from 'vitest';
import { parseScript } from '../../src/shared/parser/timestamps';
import { buildGlobalContext } from '../../src/shared/nlp/context';
import { planSegments } from '../../src/shared/nlp/planner';
import { extractPeriod, periodLabel, roleOf, varietyPenalty } from '../../src/shared/nlp/story';
import { locationCheck, periodCheck, unrelatedPersonCheck, unusableCheck, verifyPerson } from '../../src/shared/rank/checks';
import { scoreCandidate } from '../../src/shared/rank/score';
import { orderConcepts } from '../../src/shared/engine/research';
import { needsRecovery } from '../../src/shared/engine/recovery';
import { emptyPrefs, isRejectedAsset, prefMultiplier, recordFeedback, rejectAsset } from '../../src/shared/prefs';
import { isCompleteFile, pixelQa } from '../../src/shared/media/convert';
import { makeRights, rightsFromLicenseCode } from '../../src/shared/providers/rights';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import type { Candidate, Entity, GlobalContext, VisualConcept } from '../../src/shared/types';
import { UBN_SCRIPT, UBN_TITLE } from '../fixtures/ubn';
import { BRIDGE_SCRIPT, BRIDGE_TITLE } from '../fixtures/scripts';

function cand(p: Partial<Candidate>): Candidate {
  return {
    id: p.id ?? `wikimedia:${Math.random()}`,
    provider: 'wikimedia',
    assetId: '1',
    kind: 'image',
    title: 'Untitled',
    description: '',
    tags: [],
    creator: 'x',
    sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:x.jpg',
    thumbnailUrl: '',
    rights: makeRights(rightsFromLicenseCode('cc-by-4.0'), 'x', 't', 'u'),
    credibility: 0.85,
    query: 'q',
    pass: 'exact',
    width: 1920,
    height: 1280,
    ...p,
  };
}

function concept(p: Partial<VisualConcept>): VisualConcept {
  return { type: 'location', subject: 'X', subjectKey: 'x', rationale: '', entities: [], requiredTerms: [], terms: [], queries: { exact: [], expanded: [], archival: [], contextual: [] }, score: 0.8, source: 'rules', ...p };
}

async function plan(title: string, script: string) {
  const parse = parseScript(script);
  const { context, stream } = await buildGlobalContext(title, parse, null, { maxLookups: 0 });
  return { parse, context, plans: planSegments({ segments: parse.segments, stream, context, settings: DEFAULT_SETTINGS }) };
}

describe('story periods', () => {
  it('reads years, decades, centuries and the present', () => {
    expect(extractPeriod('In May 2001, prosecutors')).toMatchObject({ year: 2001, from: 2001, to: 2001 });
    expect(extractPeriod('during the 1980s')).toMatchObject({ from: 1980, to: 1989 });
    expect(extractPeriod('by the late seventies')).toMatchObject({ from: 1976, to: 1979 });
    expect(extractPeriod("in the '90s")).toMatchObject({ from: 1990, to: 1999 });
    expect(extractPeriod('in the early 19th century')).toMatchObject({ from: 1800, to: 1833 });
    expect(extractPeriod('the 1800s')).toMatchObject({ from: 1800, to: 1899 });
    expect(extractPeriod('the 2000s')).toMatchObject({ from: 2000, to: 2009 });
    expect(extractPeriod('Today the bridge carries')?.source).toBe('present');
    expect(extractPeriod('1500 members joined')).toBeUndefined();
    expect(periodLabel({ from: 1869, to: 1883, source: 'segment' })).toBe('1869–1883');
  });

  it('carries the period forward through the story', async () => {
    const { plans } = await plan(UBN_TITLE, UBN_SCRIPT);
    expect(plans[0].story?.period).toMatchObject({ year: 2001, source: 'segment' });
    expect(plans[2].story?.period).toMatchObject({ year: 2001, source: 'inherited' });
    expect(plans[6].story?.period).toMatchObject({ year: 2009 });
    expect(plans[9].story?.period.year).toBe(2009);
  });
});

describe('scenes and visual continuity', () => {
  it('groups timestamps about the same subject and varies the role within a scene', async () => {
    const { plans } = await plan(UBN_TITLE, UBN_SCRIPT);
    // 0:00-0:05 are one scene about the indictment: establishing shot, then the record.
    expect(plans[0].story?.sceneId).toBe(plans[1].story?.sceneId);
    expect(roleOf(plans[0].concepts[0])).toBe('establishing');
    expect(roleOf(plans[1].concepts[0])).toBe('record');
    // Within every multi-timestamp scene, consecutive picks never repeat the same subject.
    for (let i = 1; i < plans.length; i++) expect(plans[i].concepts[0].subjectKey).not.toBe(plans[i - 1].concepts[0].subjectKey);
  });

  it('follows the editor ladder on a history script', async () => {
    const { plans } = await plan(BRIDGE_TITLE, BRIDGE_SCRIPT);
    const roles = plans.map((p) => roleOf(p.concepts[0]));
    // A real mix: not one role dominating the timeline.
    const counts = roles.reduce<Record<string, number>>((m, r) => ((m[r] = (m[r] ?? 0) + 1), m), {});
    expect(Math.max(...Object.values(counts)) / roles.length).toBeLessThanOrEqual(0.5);
    let repeats = 0;
    for (let i = 1; i < roles.length; i++) if (roles[i] === roles[i - 1] && plans[i].story?.sceneId === plans[i - 1].story?.sceneId) repeats++;
    expect(repeats).toBeLessThanOrEqual(2);
  });

  it('penalises over-used categories and orders concepts with actual picks', () => {
    expect(varietyPenalty(['portrait'], [['portrait'], ['place'], ['portrait'], ['portrait']])).toBeGreaterThan(0.2);
    expect(varietyPenalty(['map'], [['portrait'], ['place']])).toBe(0);
    const a = concept({ type: 'portrait', subject: 'A', subjectKey: 'a', score: 0.7, adjusted: 0.7 });
    const b = concept({ type: 'location', subject: 'B', subjectKey: 'b', score: 0.66, adjusted: 0.66 });
    const ordered = orderConcepts([a, b], { recentCats: [['portrait'], ['portrait'], ['portrait']] });
    expect(ordered[0]).toBe(b);
  });
});

const ctx1880: GlobalContext = {
  title: 't',
  mainTopic: 'Brooklyn Bridge',
  niche: 'history',
  nicheScores: {},
  tone: 'neutral',
  entities: [
    { key: 'brooklyn bridge', name: 'Brooklyn Bridge', kind: 'place', mentions: 3, firstSegment: 0, segments: [], aliases: [], coords: { lat: 40.706, lon: -73.997 }, description: 'suspension bridge in New York City' },
    { key: 'manhattan', name: 'Manhattan', kind: 'place', mentions: 1, firstSegment: 0, segments: [], aliases: [], coords: { lat: 40.78, lon: -73.97 }, description: 'borough of New York City' },
    { key: 'washington roebling', name: 'Washington Roebling', kind: 'person', mentions: 2, firstSegment: 0, segments: [], aliases: ['Washington A. Roebling'], year: 1837, deathYear: 1926, wikidataId: 'Q1236040', matchConfidence: 0.9 },
    { key: 'john a roebling', name: 'John A. Roebling', kind: 'person', mentions: 1, firstSegment: 0, segments: [], aliases: ['John Augustus Roebling'], year: 1806, deathYear: 1869 },
  ],
  years: [1869, 1883],
  period: { from: 1869, to: 1883 },
  keywords: [],
  aiAssisted: false,
};

describe('historical period accuracy', () => {
  const p1878 = { year: 1878, from: 1878, to: 1878, source: 'segment' as const };
  it('rejects modern images for historical events and records', () => {
    const ev = concept({ type: 'archival_photo', role: 'event', subject: 'Brooklyn Bridge construction', period: p1878 });
    const r = periodCheck(cand({ title: 'Brooklyn Bridge at sunset', year: 2016 }), ev, p1878);
    expect('reject' in r).toBe(true);
  });
  it('allows a modern view of a place, clearly labelled', () => {
    const loc = concept({ type: 'location', subject: 'Brooklyn Bridge', period: p1878 });
    const r = periodCheck(cand({ title: 'Brooklyn Bridge at sunset', year: 2016 }), loc, p1878);
    expect('factor' in r && r.factor < 1 && r.note).toMatch(/Modern view/);
  });
  it('accepts period images and modern markers are detected', () => {
    const ev = concept({ type: 'archival_photo', role: 'event', period: p1878 });
    expect(periodCheck(cand({ title: 'Brooklyn Bridge under construction', year: 1881 }), ev, p1878)).toEqual({ factor: 1 });
    expect('reject' in periodCheck(cand({ title: 'Brooklyn Bridge drone shot 4K' }), ev, p1878)).toBe(true);
  });
});

describe('exact person verification', () => {
  const known = new Set(['washington', 'roebling', 'john', 'brooklyn', 'bridge']);
  const wash = ctx1880.entities[2] as Entity;
  const portrait = concept({ type: 'portrait', subject: 'Washington Roebling', subjectKey: 'washington roebling', entities: ['washington roebling'] });
  it('requires the full name in the caption or a matching category', () => {
    expect(verifyPerson(cand({ title: 'Washington Roebling, chief engineer, c. 1870', year: 1870 }), portrait, wash, known)).toMatchObject({ level: 'caption' });
    expect(verifyPerson(cand({ title: 'Portrait, c. 1870', tags: ['Washington Roebling'] }), portrait, wash, known)).toMatchObject({ level: 'category' });
    expect('reject' in verifyPerson(cand({ title: 'Mr. Roebling at the bridge' }), portrait, wash, known)).toBe(true);
  });
  it('never substitutes a relative with the same surname', () => {
    expect('reject' in verifyPerson(cand({ title: 'John A. Roebling portrait', year: 1860 }), portrait, wash, known)).toBe(true);
    expect('reject' in verifyPerson(cand({ title: 'Grave of Washington Roebling, Cedar Grove Cemetery' }), portrait, wash, known)).toBe(true);
    expect('reject' in verifyPerson(cand({ title: "Washington Roebling's house in Trenton" }), portrait, wash, known)).toBe(true);
    expect('reject' in verifyPerson(cand({ title: 'Washington Roebling', year: 1820 }), portrait, wash, known)).toBe(true); // before birth
  });
  it('accepts the Wikidata image of the matched entity', () => {
    const direct = verifyPerson(cand({ title: 'WashingtonRoebling', pass: 'direct' }), portrait, { ...wash, imageFile: 'WashingtonRoebling.jpg' }, known);
    expect(direct).toMatchObject({ level: 'wikidata' });
  });
  it('rejects pictures of people who are not in the story', () => {
    const loc = concept({ type: 'location', subject: 'Brooklyn Bridge' });
    expect('reject' in unrelatedPersonCheck(cand({ title: 'Portrait of Michael Bloomberg', description: 'official portrait' }), loc, ctx1880)).toBe(true);
    expect(unrelatedPersonCheck(cand({ title: 'Brooklyn Bridge from Manhattan' }), loc, ctx1880)).toEqual({ factor: 1 });
  });
  it('scores a portrait only with verified identity and exposes the evidence', () => {
    const sc = { context: ctx1880, settings: DEFAULT_SETTINGS, segmentDuration: 5, recent: [], usedIds: new Set<string>(), entities: new Map(ctx1880.entities.map((e) => [e.key, e])) };
    const good = scoreCandidate(cand({ title: 'Washington Roebling, chief engineer, c. 1870', year: 1870 }), portrait, sc);
    expect(good.rejectReason).toBeUndefined();
    expect(good.verification?.detail).toMatch(/Washington Roebling/);
    const bad = scoreCandidate(cand({ title: 'John A. Roebling portrait', year: 1860 }), portrait, sc);
    expect(bad.rejectReason).toMatch(/Identity not verified/);
  });
});

describe('visual quality control', () => {
  it('rejects placeholders, odd shapes and wrong locations', () => {
    const loc = concept({ type: 'location', subject: 'Manhattan', place: 'Manhattan' });
    expect('reject' in unusableCheck(cand({ title: 'NYC logo' }), loc, ctx1880)).toBe(true);
    expect('reject' in unusableCheck(cand({ title: 'Skyline strip', width: 6000, height: 900 }), loc, ctx1880)).toBe(true);
    expect('reject' in locationCheck(cand({ title: 'Manhattan Beach pier', coords: { lat: 33.88, lon: -118.41 } }), loc, ctx1880)).toBe(true);
    expect(locationCheck(cand({ title: 'Midtown', coords: { lat: 40.754, lon: -73.984 } }), loc, ctx1880)).toEqual({ factor: 1 });
  });
  it('detects truncated files and blank frames', () => {
    expect(isCompleteFile(new Uint8Array([1, 2, 0xff, 0xd9]), 'jpg')).toBe(true);
    expect(isCompleteFile(new Uint8Array([1, 2, 3, 4]), 'jpg')).toBe(false);
    const flat = new Uint8ClampedArray(64 * 36 * 4).fill(128);
    expect(pixelQa(flat, 64, 36, false).ok).toBe(false);
    const noisy = new Uint8ClampedArray(64 * 36 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 37) % 251));
    expect(pixelQa(noisy, 64, 36, false).ok).toBe(true);
  });
});

describe('user preferences', () => {
  const c = cand({ id: 'wikimedia:42', provider: 'pexels', mediaUrl: 'https://images.pexels.com/x.jpg' });
  it('learns from feedback and explicit choices', () => {
    let p = emptyPrefs();
    p = recordFeedback(p, c, ['stock'], 'down');
    p = recordFeedback(p, c, ['stock'], 'down');
    expect(prefMultiplier(p, ['stock'], 'pexels')).toBeLessThan(0.9);
    p = { ...p, types: { portrait: 'favorite' } };
    expect(prefMultiplier(p, ['portrait'], 'wikimedia')).toBeGreaterThan(1.05);
    // Changing a vote moves the count instead of double counting.
    const q = recordFeedback(emptyPrefs(), c, ['place'], 'up', undefined);
    const q2 = recordFeedback(q, c, ['place'], 'down', 'up');
    expect(q2.feedback.types.place).toEqual({ up: 0, down: 1 });
  });
  it('never picks a rejected visual or a rejected source again', () => {
    const p = rejectAsset(emptyPrefs(), c);
    expect(isRejectedAsset(p, c)).toBe(true);
    const sc = { context: ctx1880, settings: DEFAULT_SETTINGS, segmentDuration: 5, recent: [], usedIds: new Set<string>(), entities: new Map(), prefs: p };
    expect(scoreCandidate(c, concept({}), sc).rejectReason).toMatch(/rejected/);
    const sc2 = { ...sc, prefs: { ...emptyPrefs(), sources: { wikimedia: 'rejected' as const } } };
    expect(scoreCandidate(cand({ title: 'Manhattan' }), concept({}), sc2).rejectReason).toMatch(/turned off/);
  });
});

describe('gap recovery selection', () => {
  it('targets text cards and missing timestamps, never the user’s own choices', () => {
    const tc = { status: 'done', selected: cand({ provider: 'generated' }), concept: concept({ type: 'title_card' }) };
    expect(needsRecovery(tc)).toBe(true);
    expect(needsRecovery({ ...tc, userLocked: true })).toBe(false);
    expect(needsRecovery({ status: 'missing' })).toBe(true);
    expect(needsRecovery({ status: 'done', selected: cand({}), concept: concept({}) })).toBe(false);
  });
});

describe('regressions found in the live evaluation', () => {
  const known = new Set(['washington', 'roebling', 'john', 'emily', 'warren', 'neil', 'armstrong', 'barnum', 'charles', 'hamilton', 'houston']);
  const person = (name: string, extra: Partial<Entity> = {}): Entity => ({ key: name.toLowerCase(), name, kind: 'person', mentions: 2, firstSegment: 0, segments: [], aliases: [], ...extra });
  const portraitOf = (name: string) => concept({ type: 'portrait', subject: name, subjectKey: name.toLowerCase(), entities: [name.toLowerCase()] });
  const rejected = (title: string, name: string, extra: Partial<Candidate> = {}, ent: Partial<Entity> = {}) => 'reject' in verifyPerson(cand({ title, ...extra }), portraitOf(name), person(name, ent), known);

  it('does not mistake things named after a person for the person', () => {
    expect(rejected('John A. Roebling Suspension Bridge 2', 'John A. Roebling')).toBe(true);
    expect(rejected('Emily Warren Roebling plaque - Brookling Bridge, New York City', 'Emily Warren Roebling')).toBe(true);
    expect(rejected("P.T. Barnum's residence, Bridgeport, Ct.", 'P. T. Barnum')).toBe(true);
  });
  it('does not take maps, cards or the photographer credit as a portrait', () => {
    expect(rejected('Battle of Antietam map', 'Washington Roebling', { tags: ['Washington Roebling'] })).toBe(true);
    expect(rejected('World War I Draft Registration Card for Charles Hamilton Houston - NARA', 'Charles Hamilton Houston')).toBe(true);
    expect(rejected('Buzz Aldrin by Neil Armstrong', 'Neil Armstrong')).toBe(true);
    // Real portraits still pass
    expect(rejected('Brooklyn Museum - Portrait of Emily Warren Roebling', 'Emily Warren Roebling')).toBe(false);
    expect(rejected('Apollo 11 Crew', 'Michael Collins', { tags: ['Michael Collins in 1969'] })).toBe(false);
  });
  it('rejects vector emblems for location shots and modern context for old periods', () => {
    const loc = concept({ type: 'location', subject: 'California' });
    expect('reject' in unusableCheck(cand({ title: 'Bear of California (black)', drawing: true }), loc, ctx1880)).toBe(true);
    const ctxConcept = concept({ type: 'contextual', subject: 'air pressure' });
    expect('reject' in periodCheck(cand({ title: 'B-Roll Footage', year: 2023 }), ctxConcept, { year: 1870, from: 1870, to: 1870, source: 'segment' })).toBe(true);
  });
  it('requires every word of a contextual phrase and skips number phrases', async () => {
    const { plans } = await plan(UBN_TITLE, UBN_SCRIPT);
    const guide = plans.flatMap((p) => p.concepts).find((c) => c.type === 'contextual' && /gang guide/i.test(c.subject));
    if (guide) expect(guide.requiredTerms).toEqual(expect.arrayContaining(['gang', 'guide']));
    for (const p of plans) for (const c of p.concepts) expect(c.subject).not.toMatch(/^(twenty-four|three weeks)$/i);
  });
  it('never draws a comparison map of a place and something inside it', async () => {
    const { plans } = await plan(BRIDGE_TITLE, BRIDGE_SCRIPT);
    for (const p of plans) for (const c of p.concepts) expect(c.subject).not.toBe('Map: Brooklyn Bridge vs Brooklyn');
  });
});

describe('period accuracy in both directions', () => {
  it('rejects a 19th-century engraving for a 2001 passage', () => {
    const loc = concept({ type: 'location', subject: 'New York' });
    expect('reject' in periodCheck(cand({ title: 'New York, bird’s-eye view', year: 1876 }), loc, { year: 2001, from: 2001, to: 2001, source: 'inherited' })).toBe(true);
    expect(periodCheck(cand({ title: 'New York skyline', year: 1998 }), loc, { year: 2001, from: 2001, to: 2001, source: 'inherited' })).toEqual({ factor: 1 });
  });
});

describe('second round of live-evaluation regressions', () => {
  const known = new Set(['washington', 'roebling', 'john', 'columbia']);
  const person = (name: string, extra: Partial<Entity> = {}): Entity => ({ key: name.toLowerCase(), name, kind: 'person', mentions: 2, firstSegment: 0, segments: [], aliases: [], ...extra });
  const portraitOf = (name: string) => concept({ type: 'portrait', subject: name, subjectKey: name.toLowerCase(), entities: [name.toLowerCase()] });
  const rejected = (title: string, name: string, ent: Partial<Entity> = {}) => 'reject' in verifyPerson(cand({ title }), portraitOf(name), person(name, ent), known);
  it('rejects namesakes, companies and single names', () => {
    expect(rejected('Washington A. Roebling II at wheel of Roebling Planche Racer', 'Washington Roebling', { aliases: ['Washington A. Roebling'] })).toBe(true);
    expect(rejected('Abandoned John A Roebling Steel and Wire Plant', 'John A. Roebling')).toBe(true);
    expect(rejected('Columbia community receives $100,000 from Walmart', 'Columbia')).toBe(true);
  });
  it('never uses tragedy imagery as generic B-roll', async () => {
    const { sensitiveCheck } = await import('../../src/shared/rank/checks');
    const loc = concept({ type: 'location', subject: 'New York' });
    expect('reject' in sensitiveCheck(cand({ title: 'September 14 2001', description: 'Ground Zero rescue workers' }), loc, 'They named Omar Portee as the alleged leader')).toBe(true);
    expect(sensitiveCheck(cand({ title: 'Ground Zero, September 2001' }), loc, 'After the attacks, Ground Zero smouldered for weeks')).toEqual({ factor: 1 });
  });
  it('rejects named strangers and verdicts in crime stories', () => {
    const ctxCrime = { ...ctx1880, niche: 'true_crime' as const };
    const c2 = concept({ type: 'contextual', subject: 'Racketeering' });
    expect('reject' in unrelatedPersonCheck(cand({ title: 'Verdict - all guilty except Ronald Betso, 11:00 am, August 4, 1988' }), c2, ctxCrime)).toBe(true);
  });
  it('reads "Washington, D.C." as one place', async () => {
    const { context } = await plan('Test', '(0:00) He studied law at Howard University in Washington, D.C. for three years.');
    expect(context.entities.some((e) => e.name === 'Washington, D.C.' && e.kind === 'place')).toBe(true);
    expect(context.entities.some((e) => e.name === 'D.C')).toBe(false);
  });
});

describe('maiden names and aliases', () => {
  it('never accepts a different person who shares a maiden-name alias', () => {
    const emily: Entity = { key: 'emily warren roebling', name: 'Emily Warren Roebling', kind: 'person', mentions: 2, firstSegment: 0, segments: [], aliases: ['Emily Warren', 'Emily Roebling'], year: 1843, deathYear: 1903 };
    const portrait = concept({ type: 'portrait', subject: 'Emily Warren Roebling', subjectKey: 'emily warren roebling', entities: ['emily warren roebling'] });
    const known = new Set(['emily', 'warren', 'roebling']);
    expect('reject' in verifyPerson(cand({ title: 'Portrait of NREL scientist Emily Warren', year: 2016 }), portrait, emily, known)).toBe(true);
    expect('reject' in verifyPerson(cand({ title: 'Emily Roebling, c. 1896' }), portrait, emily, known)).toBe(false);
  });
});
