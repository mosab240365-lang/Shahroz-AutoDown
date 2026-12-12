import { describe, expect, it } from 'vitest';
import { isEligible, makeRights, rightsFromLicenseCode, stripHtml } from '../../src/shared/providers/rights';
import { dhashFromRgba, hamming, normalizeMediaUrl, sha256Hex } from '../../src/shared/dedupe/hash';
import { safeName, sniffFormat } from '../../src/shared/media/verify';
import { normalizeWikimediaUrl } from '../../src/shared/providers/wikimedia';
import { computeStats } from '../../src/shared/stats';
import { allReports, toCsv } from '../../src/shared/reports/reports';
import { DEFAULT_SETTINGS, withoutSecrets } from '../../src/shared/settings';
import type { Candidate, Project, SegmentState } from '../../src/shared/types';

describe('licence parsing and the mandatory eligibility filter', () => {
  const r = (code: string) => makeRights(rightsFromLicenseCode(code), 'A', 'T', 'https://x');
  it('parses CC codes', () => {
    expect(rightsFromLicenseCode('cc-by-sa-4.0').status).toBe('cc_by_sa');
    expect(rightsFromLicenseCode('CC BY 2.0').license).toBe('CC BY 2.0');
    expect(rightsFromLicenseCode('cc0').status).toBe('cc0');
    expect(rightsFromLicenseCode('pdm').status).toBe('public_domain');
    expect(rightsFromLicenseCode('by-nc-nd').status).toBe('cc_by_nc_nd');
    expect(rightsFromLicenseCode('something odd').status).toBe('unknown');
  });
  it('commercial policy excludes NC, ND and unknown', () => {
    expect(isEligible(r('cc-by-4.0'), 'commercial')).toBe(true);
    expect(isEligible(r('cc-by-sa'), 'commercial')).toBe(true);
    expect(isEligible(r('cc0'), 'commercial')).toBe(true);
    expect(isEligible(r('cc-by-nc'), 'commercial')).toBe(false);
    expect(isEligible(r('cc-by-nd'), 'commercial')).toBe(false);
    expect(isEligible(r('mystery'), 'commercial')).toBe(false);
    expect(isEligible(r('mystery'), 'noncommercial')).toBe(false);
  });
  it('non-commercial and PD-only policies', () => {
    expect(isEligible(r('cc-by-nc'), 'noncommercial')).toBe(true);
    expect(isEligible(r('cc-by'), 'public_domain_only')).toBe(false);
    expect(isEligible(r('pd'), 'public_domain_only')).toBe(true);
  });
  it('builds attribution text', () => {
    expect(r('cc-by-sa-4.0').attributionText).toContain('licensed under CC BY-SA 4.0');
    expect(r('cc-by-sa-4.0').attributionRequired).toBe(true);
    expect(r('cc0').attributionRequired).toBe(false);
  });
  it('strips HTML from metadata', () => {
    expect(stripHtml('<a href="x">Bob</a> &amp; <b>Ann</b>')).toBe('Bob & Ann');
  });
});

describe('duplicate detection', () => {
  it('sha256', async () => {
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('dHash is stable and hamming measures difference', () => {
    const img = new Uint8ClampedArray(9 * 8 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 7) % 255));
    const a = dhashFromRgba(img);
    const brighter = img.map((v, i) => (i % 4 === 3 ? v : Math.min(255, v + 3)));
    expect(a).toHaveLength(16);
    expect(hamming(a, dhashFromRgba(brighter))).toBeLessThanOrEqual(7);
    expect(hamming(a, a)).toBe(0);
    expect(hamming('ffffffffffffffff', '0000000000000000')).toBe(64);
  });
  it('normalises media URLs across renditions', () => {
    const full = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Foo_bar.jpg';
    const thumb = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Foo_bar.jpg/1920px-Foo_bar.jpg?utm_source=x';
    expect(normalizeMediaUrl(thumb)).toBe(normalizeMediaUrl(full));
    expect(normalizeMediaUrl('https://tile.loc.gov/storage-services/service/pnp/cph/3b40000/3b40500/3b40581r.jpg')).toBe(
      normalizeMediaUrl('https://tile.loc.gov/storage-services/service/pnp/cph/3b40000/3b40500/3b40581v.jpg'),
    );
  });
  it('rewrites the thumb host to upload.wikimedia.org', () => {
    expect(normalizeWikimediaUrl('https://thumb.wikimedia.org/wikipedia/commons/thumb/8/8a/X.jpg/960px-X.jpg?utm_source=a')).toBe('https://upload.wikimedia.org/wikipedia/commons/thumb/8/8a/X.jpg/960px-X.jpg');
  });
});

describe('format verification from magic bytes', () => {
  const bytes = (...xs: (number | string)[]) => new Uint8Array(xs.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])));
  it('identifies real formats', () => {
    expect(sniffFormat(bytes(0xff, 0xd8, 0xff, 0xe0))?.ext).toBe('jpg');
    expect(sniffFormat(bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a))?.ext).toBe('png');
    expect(sniffFormat(bytes('RIFF', 0, 0, 0, 0, 'WEBP'))?.ext).toBe('webp');
    expect(sniffFormat(bytes(0, 0, 0, 0x18, 'ftypisom', 0, 0))?.ext).toBe('mp4');
    expect(sniffFormat(bytes(0, 0, 0, 0x14, 'ftypqt  ', 0, 0))?.ext).toBe('mov');
    expect(sniffFormat(bytes(0, 0, 0, 0x1c, 'ftypavif', 0, 0))?.kind).toBe('image');
    expect(sniffFormat(bytes(0x1a, 0x45, 0xdf, 0xa3))?.ext).toBe('webm');
    expect(sniffFormat(bytes('<!DOCTYPE html>'))).toBeNull();
  });
  it('webp/webm are flagged as not editor friendly (never renamed)', () => {
    expect(sniffFormat(bytes('RIFF', 0, 0, 0, 0, 'WEBP'))?.editorFriendly).toBe(false);
    expect(sniffFormat(bytes(0x1a, 0x45, 0xdf, 0xa3))?.editorFriendly).toBe(false);
  });
  it('makes Windows-safe folder names', () => {
    expect(safeName('Who Was Moses? Full: Documentary')).toBe('Who Was Moses Full Documentary');
    expect(safeName('con')).toBe('con_');
    expect(safeName('...')).toBe('Untitled Project');
    expect(safeName('Ünïcödé — 東京')).toBe('Ünïcödé — 東京');
  });
});

describe('reports and stats', () => {
  const cand: Candidate = {
    id: 'wikimedia:1',
    provider: 'wikimedia',
    assetId: '1',
    kind: 'image',
    title: 'Courthouse, "Foley Square"',
    description: '',
    tags: [],
    creator: 'Jane',
    sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:X.jpg',
    thumbnailUrl: '',
    rights: makeRights(rightsFromLicenseCode('cc-by-sa-4.0'), 'Jane', 'Courthouse', 'https://commons.wikimedia.org/wiki/File:X.jpg'),
    credibility: 0.9,
    query: 'q',
    pass: 'exact',
    score: 0.8,
    eligible: true,
  };
  const seg = (i: number, ts: string, done: boolean): SegmentState => ({
    index: i,
    rawLabel: `(${ts})`,
    timestamp: ts,
    seconds: i * 5,
    endSeconds: null,
    duration: 5,
    durationEstimated: false,
    text: 'Narration, with "quotes"',
    filenameBase: ts.replace(/:/g, '-'),
    issues: [],
    projectId: 'p',
    status: done ? 'done' : 'missing',
    candidates: [],
    reviewLinks: [],
    alternatives: [],
    attempts: 1,
    passesRun: ['exact'],
    selected: done ? cand : undefined,
    download: done ? { filename: 'x/0-00.jpg', savedName: '0-00.jpg', mime: 'image/jpeg', ext: 'jpg', bytes: 1000, sourceUrl: 'https://u', downloadedAt: '2026-01-01', candidateId: cand.id } : undefined,
    missingReason: done ? undefined : 'none found',
  });
  const segs = [seg(0, '0:00', true), seg(1, '0:05', false)];
  const project: Project = {
    id: 'p',
    title: 'T',
    folderName: 'T',
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
    status: 'completed',
    settings: withoutSecrets({ ...DEFAULT_SETTINGS, keys: { pexels: 'SECRET-KEY-123' }, ai: { ...DEFAULT_SETTINGS.ai, apiKey: 'sk-ant-secret' } }),
    parse: { warnings: [], preamble: '', lastTimestamp: '0:05', totalDuration: 10, wordsPerSecond: 2.5 },
    stats: computeStats(segs),
    log: [],
  };
  it('counts real progress', () => {
    expect(project.stats).toMatchObject({ total: 2, researched: 2, found: 1, downloaded: 1, missing: 1, images: 1, bytes: 1000 });
  });
  it('escapes CSV correctly', () => {
    expect(toCsv([['a,b', 'say "hi"']])).toContain('"a,b","say ""hi"""');
  });
  it('writes every report and never includes credentials', () => {
    const reports = allReports(project, segs);
    expect(reports.map((r) => r.name)).toEqual(expect.arrayContaining(['Sources.csv', 'Visual_Timeline.csv', 'Attributions.txt', 'Missing_Visuals.csv', 'Project.json', 'Research_Report.html']));
    const all = reports.map((r) => r.content).join('\n');
    expect(all).not.toContain('SECRET-KEY-123');
    expect(all).not.toContain('sk-ant-secret');
    const missing = reports.find((r) => r.name === 'Missing_Visuals.csv')!.content;
    expect(missing).toContain('0:05');
    expect(missing).not.toContain('0:00,');
    expect(reports.find((r) => r.name === 'Attributions.txt')!.content).toContain('CC BY-SA 4.0');
  });
});
