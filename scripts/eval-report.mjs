// Prints and saves a comparison of eval/results-*.json (e.g. "baseline" vs "new").
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'eval');
const labels = (process.argv[2] ?? 'baseline,new').split(',');
const data = Object.fromEntries(labels.filter((l) => existsSync(join(dir, `results-${l}.json`))).map((l) => [l, JSON.parse(readFileSync(join(dir, `results-${l}.json`), 'utf8'))]));
const have = Object.keys(data);
if (!have.length) {
  console.log('No results found in eval/.');
  process.exit(0);
}
const keys = [
  ['licensedMedia', 'Licensed media (real photos/footage)', 'up'],
  ['generatedGraphics', 'Generated maps/charts', ''],
  ['textCards', 'Text cards (no licensed match)', 'down'],
  ['missing', 'Gaps (nothing)', 'down'],
  ['recovered', 'Recovered by gap recovery', ''],
  ['periodViolations', 'Period violations', 'down'],
  ['unverifiedPortraits', 'Unverified portraits', 'down'],
  ['unrelatedPeople', 'Unrelated people shown', 'down'],
  ['portraitsVerified', 'Portraits with identity evidence', 'up'],
  ['modernViewsLabelled', 'Modern views labelled', ''],
  ['distinctCategories', 'Distinct visual categories', 'up'],
  ['adjacentSameCategory', 'Back-to-back same category', 'down'],
  ['longestSameCategoryRun', 'Longest same-category run', 'down'],
  ['duplicateMedia', 'Duplicate media (same file)', 'down'],
  ['sameWorkTwice', 'Same work used twice (other file)', 'down'],
  ['tragedyImageryMisused', 'Tragedy imagery used out of context', 'down'],
];
const scripts = [...new Set(have.flatMap((l) => Object.keys(data[l])))];
const out = [];
const sum = (l, k) => scripts.reduce((a, s) => a + (data[l][s]?.metrics?.[k] ?? 0), 0);
out.push(`# Evaluation: ${have.join(' vs ')}`, '', `Scripts: ${scripts.join(', ')} · ${scripts.reduce((a, s) => a + (data[have[0]][s]?.metrics.timestamps ?? 0), 0)} timestamps`, '');
out.push(`| Metric | ${have.join(' | ')} |`, `|---|${have.map(() => '---:').join('|')}|`);
for (const [k, label] of keys) out.push(`| ${label} | ${have.map((l) => sum(l, k)).join(' | ')} |`);
out.push(`| Run time (s) | ${have.map((l) => scripts.reduce((a, s) => a + (data[l][s]?.seconds ?? 0), 0)).join(' | ')} |`, '');
for (const s of scripts) {
  out.push(`## ${s}`, '');
  out.push(`| Metric | ${have.join(' | ')} |`, `|---|${have.map(() => '---:').join('|')}|`);
  for (const [k, label] of keys) out.push(`| ${label} | ${have.map((l) => data[l][s]?.metrics?.[k] ?? '').join(' | ')} |`);
  out.push('');
  for (const l of have) {
    const rows = data[l][s]?.rows ?? [];
    out.push(`### ${s} · ${l}`, '', '| Time | Category | Concept | Pick | Source | Flags |', '|---|---|---|---|---|---|');
    for (const r of rows) {
      const flags = [r.periodViolation && `PERIOD: ${r.periodViolation}`, r.unverifiedPerson && `UNVERIFIED: ${r.unverifiedPerson}`, r.unrelatedPerson && `UNRELATED: ${r.unrelatedPerson}`, r.sensitive && `TRAGEDY: ${r.sensitive}`, r.recovered && 'recovered', r.verification && `✔ ${r.verification}`, r.periodNote && `⚠ ${r.periodNote}`]
        .filter(Boolean)
        .join('; ');
      const pick = r.kind === 'media' ? (r.title ?? '').slice(0, 70) : r.kind;
      out.push(`| ${r.ts} | ${r.category} | ${(r.concept ?? '').slice(0, 45)} | ${pick.replace(/\|/g, '/')} | ${r.provider ?? ''} | ${flags.replace(/\|/g, '/')} |`);
    }
    out.push('');
  }
}
const md = out.join('\n');
writeFileSync(join(dir, 'REPORT.md'), md);
console.log(md);
