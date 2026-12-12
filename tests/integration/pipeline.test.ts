// Live pipeline test of the acceptance script (parse → context → plan → multi-pass search → rank).
import { expect, it } from 'vitest';
import { runPipeline } from './pipeline.helpers';
import { UBN_SCRIPT, UBN_TITLE } from '../fixtures/ubn';

it('United Blood Nation: one eligible visual (or generated graphic) per timestamp', async () => {
  const { results } = await runPipeline(UBN_TITLE, UBN_SCRIPT);
  expect(results.map((x) => x.seg.filenameBase)).toEqual(['0-00', '0-05', '0-10', '0-15', '0-20', '0-24', '0-30', '0-34', '0-39', '0-44']);
  const used = new Set<string>();
  for (const { seg, r } of results) {
    const pick = r.ranked[0];
    console.log(`${seg.timestamp} [${r.concept?.type}] ${r.concept?.subject} → ${r.graphic ? `generated ${r.graphic.kind}` : pick ? `${pick.provider}: ${pick.title.slice(0, 60)} (${pick.rights.license}, ${pick.score})` : `MISSING ${r.missingReason}`}`);
    expect(r.graphic || pick).toBeTruthy();
    if (pick && !r.graphic) {
      expect(pick.eligible).toBe(true);
      expect(used.has(pick.id)).toBe(false);
      used.add(pick.id);
    }
  }
}, 900_000);
