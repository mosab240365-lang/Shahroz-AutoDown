// Zips dist/ into release/Shahroz-Visual-Hunter.zip with manifest.json at the archive root.
import { zipSync } from 'fflate';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
const entries = {};
const walk = (d) => {
  for (const n of readdirSync(d).sort()) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else entries[relative(dist, p).split(sep).join('/')] = [new Uint8Array(readFileSync(p)), { level: 9, mtime: new Date('2026-01-01T00:00:00Z') }];
  }
};
walk(dist);
if (!entries['manifest.json']) throw new Error('dist/manifest.json missing — run npm run build first');
const zip = zipSync(entries);
mkdirSync(resolve(root, 'release'), { recursive: true });
const out = resolve(root, 'release/Shahroz-Visual-Hunter.zip');
writeFileSync(out, zip);
console.log(`package: ${out} (${Object.keys(entries).length} files, ${(zip.length / 1e6).toFixed(2)} MB)`);
