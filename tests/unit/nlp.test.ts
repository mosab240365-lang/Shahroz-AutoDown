import { describe, expect, it } from 'vitest';
import { parseScript } from '../../src/shared/parser/timestamps';
import { buildGlobalContext } from '../../src/shared/nlp/context';
import { planSegments } from '../../src/shared/nlp/planner';
import { buildStream } from '../../src/shared/nlp/entities';
import { classifyNiche } from '../../src/shared/nlp/niche';
import { topicFromTitle } from '../../src/shared/knowledge/wikipedia';
import { scoreCandidate } from '../../src/shared/rank/score';
import { makeRights, rightsFromLicenseCode } from '../../src/shared/providers/rights';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import type { Candidate } from '../../src/shared/types';
import { UBN_SCRIPT, UBN_TITLE } from '../fixtures/ubn';

async function offlinePlan(title: string, script: string) {
  const parse = parseScript(script);
  const { context, stream } = await buildGlobalContext(title, parse, null, { maxLookups: 0 });
  const plans = planSegments({ segments: parse.segments, stream: stream ?? buildStream(parse.segments), context, settings: DEFAULT_SETTINGS });
  return { parse, context, plans };
}

describe('title topics', () => {
  it('strips clickbait', () => {
    expect(topicFromTitle('The ENTIRE History of the United Blood Nation')).toBe('United Blood Nation');
    expect(topicFromTitle('Hip-Hop: The Untold Story of Death Row Records')).toBe('Death Row Records');
    expect(topicFromTitle('Who Was Moses? Full Documentary')).toBe('Moses');
  });
});

describe('niche detection', () => {
  it('classifies different documentary niches', () => {
    expect(classifyNiche(UBN_TITLE, UBN_SCRIPT).niche).toBe('true_crime');
    expect(classifyNiche('Who Was Moses?', '(0:00) Moses led the Israelites out of Egypt across the Red Sea toward Mount Sinai, where God gave the commandments.').niche).toBe('biblical');
    expect(classifyNiche('How Black Holes Form', '(0:00) When a massive star collapses, gravity crushes its core. NASA telescopes observe the galaxy and its orbit.').niche).toBe('science');
  });
});

describe('offline planning of the acceptance script (no network)', () => {
  it('plans exactly one primary concept per timestamp with complete-sentence context', async () => {
    const { parse, context, plans } = await offlinePlan(UBN_TITLE, UBN_SCRIPT);
    expect(parse.segments).toHaveLength(10);
    expect(plans).toHaveLength(10);
    expect(context.mainTopic).toBe('United Blood Nation');
    for (const p of plans) {
      expect(p.concepts.length).toBeGreaterThan(0);
      expect(p.contextText.length).toBeGreaterThan(parse.segments[p.segmentIndex].text.length - 1);
    }
    // 0:05 is the fragment "indictment against 15 members…": its context must be the whole sentence.
    expect(plans[1].contextText).toMatch(/^In May 2001, federal prosecutors in Manhattan/);
    // 0:10 names Omar Portee → portrait concept
    expect(plans[2].concepts[0].type).toBe('portrait');
    expect(plans[2].concepts[0].subject).toContain('Omar Portee');
    // 0:15 compares New York Bloods with the West Coast → comparison map
    expect(plans[3].concepts[0].type).toBe('comparison_map');
    // Figures are quoted cleanly (no dangling "and")
    for (const p of plans) for (const c of p.concepts) if (c.type === 'stat_card') expect(c.subject).not.toMatch(/\s(and|the|of)$/);
    // No meaningless fragment is used as a query
    for (const p of plans) for (const q of p.concepts[0].queries.exact) expect(q.split(' ').length).toBeLessThanOrEqual(8);
  });

  it('keeps adjacent visuals varied', async () => {
    const { plans } = await offlinePlan(UBN_TITLE, UBN_SCRIPT);
    for (let i = 1; i < plans.length; i++) expect(plans[i].concepts[0].subjectKey).not.toBe(plans[i - 1].concepts[0].subjectKey);
  });

  it('handles other niches and Unicode without crashing', async () => {
    const r = await offlinePlan('Who Was Moses?', '(0:00) Moses was raised in Egypt. (0:06) He fled to Midian, then returned to lead the Israelites. (0:12) At Mount Sinai he received the Ten Commandments. (0:18) Der Exodus — «Исход» — 出エジプト記.');
    expect(r.plans).toHaveLength(4);
    expect(r.context.niche).toBe('biblical');
  });
});

describe('scale', () => {
  it('plans 1,000 timestamps offline in reasonable time', async () => {
    const lines: string[] = [];
    const subjects = ['Moses led the Israelites out of Egypt', 'Pharaoh refused at the palace in Memphis', 'They crossed the Red Sea in 1446 BC', 'At Mount Sinai the law was given', 'The tabernacle was built in the desert'];
    for (let i = 0; i < 1000; i++) lines.push(`(${Math.floor((i * 5) / 60)}:${String((i * 5) % 60).padStart(2, '0')}) ${subjects[i % 5]}, part ${i}.`);
    const t0 = performance.now();
    const { plans } = await offlinePlan('The Exodus', lines.join('\n'));
    expect(plans).toHaveLength(1000);
    expect(performance.now() - t0).toBeLessThan(20000);
  }, 30000);
});

describe('ethics filter in ranking', () => {
  it('never auto-selects private people flashing gang signs for a crime topic', async () => {
    const { context, plans } = await offlinePlan(UBN_TITLE, UBN_SCRIPT);
    const concept = plans[9].concepts.find((c) => c.requiredAny?.some((t) => /blood/i.test(t))) ?? plans[9].concepts[0];
    const c: Candidate = {
      id: 'wikimedia:9',
      provider: 'wikimedia',
      assetId: '9',
      kind: 'image',
      title: 'Blood sign',
      description: "Ben flash'n gang signs",
      tags: ['Hand gestures', 'Bloods', 'Finger gestures'],
      creator: 'x',
      sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:Blood_sign.jpg',
      thumbnailUrl: '',
      rights: makeRights(rightsFromLicenseCode('cc-by-2.0'), 'x', 'Blood sign', 'u'),
      credibility: 0.9,
      query: 'Bloods',
      pass: 'exact',
    };
    const scored = scoreCandidate(c, concept, { context, settings: DEFAULT_SETTINGS, segmentDuration: 5, recent: [], usedIds: new Set(), entities: new Map(context.entities.map((e) => [e.key, e])) });
    expect(scored.rejectReason).toMatch(/private individuals/);
  });

  it('never shows a different named accused person, and never searches person roles', async () => {
    const { context, plans } = await offlinePlan(UBN_TITLE, UBN_SCRIPT);
    for (const p of plans) for (const c of p.concepts) if (!c.graphic) expect(c.subject.toLowerCase()).not.toMatch(/alleged leader|members|associates/);
    const contextual = plans[2].concepts.find((c) => c.type !== 'portrait') ?? plans[2].concepts[0];
    const c: Candidate = {
      id: 'wikimedia:fbi',
      provider: 'wikimedia',
      assetId: 'fbi',
      kind: 'image',
      title: 'Inside the FBI Podcast – Top Ten Fugitive Yulan Adonay Archa',
      description: 'Alleged gang leader added to the Ten Most Wanted list',
      tags: ['FBI Ten Most Wanted Fugitives'],
      creator: 'FBI',
      sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:x.jpg',
      thumbnailUrl: '',
      rights: makeRights({ status: 'us_government', license: 'Public domain (US government work)', commercialUse: 'yes', modification: 'yes' }, 'FBI', 'x', 'u'),
      credibility: 0.9,
      query: 'alleged leader',
      pass: 'contextual',
    };
    const scored = scoreCandidate(c, contextual, { context, settings: DEFAULT_SETTINGS, segmentDuration: 5, recent: [], usedIds: new Set(), entities: new Map(context.entities.map((e) => [e.key, e])) });
    expect(scored.rejectReason).toBeTruthy();
  });
});

describe('entity mentions', () => {
  it('tells the gang from a TV series with the same word', async () => {
    const { mentionsAsEntity, truncate } = await import('../../src/shared/nlp/text');
    const known = new Set(['west', 'coast', 'new', 'york', 'united', 'blood', 'nation', 'bloods']);
    expect(mentionsAsEntity('Blue Bloods logo', 'Bloods', known)).toBe(false);
    expect(mentionsAsEntity('Blue Bloods (TV series)', 'Bloods', known)).toBe(false);
    expect(mentionsAsEntity('West Coast Bloods graffiti', 'Bloods', known)).toBe(true);
    expect(mentionsAsEntity('Graffiti by the Bloods in Brooklyn', 'Bloods', known)).toBe(true);
    expect(mentionsAsEntity('Bloods (3667541876)', 'Bloods', known)).toBe(true);
    expect(mentionsAsEntity('bloodstain', 'Blood', known)).toBe(false);
    expect(mentionsAsEntity('Manhattan Beach Police Honda ST1300', 'Manhattan', known)).toBe(false);
    expect(mentionsAsEntity('Police Motorcycle motion blur in Manhattan NYC', 'Manhattan', known)).toBe(true);
    expect(truncate('a gang guide produced with the National Gang Intelligence Center', 30)).toBe('a gang guide produced with…');
  });
});
