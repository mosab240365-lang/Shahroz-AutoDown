// Validates the built extension in dist/ before it is packaged.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
const fail = (m) => {
  console.error(`postbuild: ${m}`);
  process.exit(1);
};

const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
if (manifest.manifest_version !== 3) fail('manifest_version must be 3');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
if (manifest.version !== pkg.version) fail(`manifest version ${manifest.version} != package.json ${pkg.version}`);
for (const f of ['sw.js', 'dashboard.html', 'offscreen.html', ...Object.values(manifest.icons)]) {
  if (!existsSync(join(dist, f))) fail(`missing ${f}`);
}

const files = [];
const walk = (d) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
};
walk(dist);

// No credentials may ever ship in the package.
const secretPatterns = [/sk-ant-[A-Za-z0-9_-]{20,}/, /sk-[A-Za-z0-9]{32,}/, /AIza[0-9A-Za-z_-]{35}/];
for (const f of files) {
  if (!/\.(js|html|json|css)$/.test(f)) continue;
  const text = readFileSync(f, 'utf8');
  for (const re of secretPatterns) if (re.test(text)) fail(`possible credential in ${f}`);
}

// The service worker must not pull in DOM-only code.
const sw = readFileSync(join(dist, 'sw.js'), 'utf8');
if (/react-dom|createRoot/.test(sw)) fail('sw.js bundles React DOM');

const total = files.reduce((n, f) => n + statSync(f).size, 0);
console.log(`postbuild: OK — ${files.length} files, ${(total / 1e6).toFixed(2)} MB`);
