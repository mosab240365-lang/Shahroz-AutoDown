// Live tests against the real, keyless sources. They need network access to the source hosts.
// Run with: npm run test:integration   (behind a proxy in Node: NODE_USE_ENV_PROXY=1)
import { describe, expect, it } from 'vitest';
import { wikimediaProvider } from '../../src/shared/providers/wikimedia';
import { locProvider } from '../../src/shared/providers/loc';
import { openverseProvider } from '../../src/shared/providers/openverse';
import { nasaProvider } from '../../src/shared/providers/nasa';
import { internetArchiveProvider } from '../../src/shared/providers/internetArchive';
import { resolveEntity } from '../../src/shared/knowledge/wikidata';
import { wikipediaSummary } from '../../src/shared/knowledge/wikipedia';
import type { MediaProvider } from '../../src/shared/providers/types';

const ctx = { keys: {}, niche: 'history' as const };
const req = (query: string, kind: 'image' | 'video' = 'image') => ({ query, kind, limit: 10, pass: 'exact' as const, targetWidth: 1920 });

async function check(p: MediaProvider, query: string, kind: 'image' | 'video' = 'image') {
  const results = await p.search(req(query, kind), ctx);
  expect(results.length).toBeGreaterThan(0);
  for (const c of results) {
    expect(c.provider).toBe(p.id);
    expect(c.kind).toBe(kind);
    expect(c.sourcePageUrl).toMatch(/^https:\/\//);
    expect(c.rights.status).toBeTruthy();
    expect(c.title.length).toBeGreaterThan(0);
  }
  return results;
}

describe('keyless media sources (live)', () => {
  it('Wikimedia Commons: images with parsed licences', async () => {
    const r = await check(wikimediaProvider, 'Brooklyn Bridge');
    expect(r.some((c) => ['cc_by', 'cc_by_sa', 'cc0', 'public_domain'].includes(c.rights.status))).toBe(true);
    const resolved = await wikimediaProvider.resolve(r[0], ctx, { maxBytes: 50e6, targetWidth: 1920, allowWebm: true });
    expect(resolved.url).toMatch(/^https:\/\/upload\.wikimedia\.org\//);
  });
  it('Library of Congress: photos with rights advisory', async () => {
    const r = await check(locProvider, 'Brooklyn Bridge');
    await locProvider.verifyRights!(r[0], ctx);
    expect(r[0].rights.license.length).toBeGreaterThan(0);
  });
  it('Openverse: CC images (anonymous)', async () => {
    await check(openverseProvider, 'Brooklyn Bridge');
  });
  it('NASA Image and Video Library (science topics)', async () => {
    const r = await nasaProvider.search(req('Saturn rings'), { keys: {}, niche: 'science' });
    expect(r.length).toBeGreaterThan(0);
  });
  it('Internet Archive: public video metadata', async () => {
    await check(internetArchiveProvider, 'Brooklyn Bridge 1940s', 'video');
  });
});

describe('knowledge sources (live)', () => {
  it('Wikidata disambiguates with topic context', async () => {
    const hit = await resolveEntity('Manhattan', 'place', 'federal prosecutors in Manhattan New York City gang indictment');
    expect(hit?.id).toBe('Q11299');
    expect(hit?.coords).toBeTruthy();
  });
  it('Wikipedia summary for the title topic', async () => {
    const s = await wikipediaSummary('United Blood Nation');
    expect(s?.extract).toMatch(/gang/i);
  });
});
