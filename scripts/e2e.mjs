// End-to-end acceptance test: loads the built extension (dist/) into Chromium, runs the
// United Blood Nation script through the real dashboard against live sources, and checks
// the files Chrome actually wrote to disk.
//
// Usage: npm run build && npm run test:e2e
// Env:   E2E_DEPTH=fast|balanced|deep (default balanced)  E2E_TIMEOUT_MIN (default 40)
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, openSync, readSync, closeSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const work = join(root, '.e2e');
const downloads = join(work, 'downloads');
const profile = join(work, 'profile');
const depth = process.env.E2E_DEPTH || 'balanced';
const timeoutMin = Number(process.env.E2E_TIMEOUT_MIN || 40);

if (!existsSync(join(dist, 'manifest.json'))) throw new Error('Run npm run build first');
rmSync(work, { recursive: true, force: true });
mkdirSync(join(profile, 'Default'), { recursive: true });
mkdirSync(downloads, { recursive: true });
writeFileSync(join(profile, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: downloads, prompt_for_download: false, directory_upgrade: true }, savefile: { default_directory: downloads } }));

const fixture = readFileSync(join(root, 'tests/fixtures/ubn.ts'), 'utf8');
const TITLE = /UBN_TITLE = '([^']+)'/.exec(fixture)[1];
const SCRIPT = /UBN_SCRIPT = `([\s\S]*?)`;/.exec(fixture)[1];
const EXPECTED = ['0-00', '0-05', '0-10', '0-15', '0-20', '0-24', '0-30', '0-34', '0-39', '0-44'];

const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const context = await chromium.launchPersistentContext(profile, {
  // The full Chromium build (channel 'chromium') runs the new headless mode, which supports extensions.
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  ...(proxy ? { proxy: { server: proxy } } : {}),
  viewport: { width: 1360, height: 900 },
  deviceScaleFactor: 2,
});

let [sw] = context.serviceWorkers();
if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 30_000 });
const extId = new URL(sw.url()).host;
console.log(`extension loaded: ${extId}`);

const page = await context.newPage();
// Playwright normally diverts downloads into its own temp folder with random names. Give Chrome its
// default behaviour back so files land in the profile's Downloads folder exactly as a user's would.
const cdp = await context.newCDPSession(page);
await cdp.send('Browser.setDownloadBehavior', { behavior: 'default' });
page.on('pageerror', (e) => console.error('[dashboard error]', e.message));
await page.goto(`chrome-extension://${extId}/dashboard.html`);
await page.evaluate(async (d) => {
  const cur = (await chrome.storage.local.get('svh_settings')).svh_settings ?? {};
  await chrome.storage.local.set({ svh_settings: { ...cur, searchDepth: d } });
}, depth);
await page.reload();

await page.getByPlaceholder('e.g. The ENTIRE History').fill(TITLE);
await page.locator('textarea').fill(SCRIPT);
const parseInfo = await page.locator('.parse-info').innerText();
console.log(`parse: ${parseInfo.replace(/\s+/g, ' ')}`);
if (!/\b10\s+timestamps/.test(parseInfo)) throw new Error('Expected 10 timestamps in the dashboard parse summary');
await page.screenshot({ path: join(work, 'dashboard-input.png'), fullPage: false });

await page.getByRole('button', { name: 'FIND & DOWNLOAD VISUALS' }).click();

const deadline = Date.now() + timeoutMin * 60_000;
let project;
let last = '';
while (Date.now() < deadline) {
  project = await page.evaluate(
    () =>
      new Promise((res, rej) => {
        const r = indexedDB.open('shahroz-visual-hunter');
        r.onsuccess = () => {
          const q = r.result.transaction('projects').objectStore('projects').getAll();
          q.onsuccess = () => res(q.result[0]);
          q.onerror = () => rej(q.error);
        };
        r.onerror = () => rej(r.error);
      }),
  );
  const s = project?.stats;
  const line = s ? `${project.status} researched ${s.researched}/${s.total} downloaded ${s.downloaded} missing ${s.missing} dup ${s.duplicatesRejected} ${s.currentTimestamp ?? ''} ${s.currentSubject ?? ''}` : 'waiting';
  if (line !== last) console.log(`[${new Date().toISOString().slice(11, 19)}] ${line}`);
  last = line;
  if (project && ['completed', 'error', 'cancelled'].includes(project.status)) break;
  await page.waitForTimeout(3000);
}
await page.waitForTimeout(2500);
await page.screenshot({ path: join(work, 'dashboard-result.png'), fullPage: true });

const segs = await page.evaluate(
  (id) =>
    new Promise((res, rej) => {
      const r = indexedDB.open('shahroz-visual-hunter');
      r.onsuccess = () => {
        const q = r.result.transaction('segments').objectStore('segments').index('byProject').getAll(id);
        q.onsuccess = () => res(q.result.sort((a, b) => a.index - b.index));
        q.onerror = () => rej(q.error);
      };
      r.onerror = () => rej(r.error);
    }),
  project.id,
);
await context.close();

// ------------------------------------------------------------------ verify files on disk
const sniff = (file) => {
  const fd = openSync(file, 'r');
  const b = Buffer.alloc(16);
  readSync(fd, b, 0, 16, 0);
  closeSync(fd);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.subarray(4, 8).toString('latin1') === 'ftyp') return b.subarray(8, 10).toString('latin1') === 'qt' ? 'mov' : 'mp4';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm';
  if (b.subarray(0, 4).toString('latin1') === 'OggS') return 'ogv';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return 'unknown';
};

const folder = join(downloads, 'Shahroz Visual Hunter', project.folderName);
const problems = [];
const results = [];
const files = existsSync(folder) ? readdirSync(folder).filter((f) => statSync(join(folder, f)).isFile()) : [];
for (const base of EXPECTED) {
  const f = files.find((x) => x.replace(/\.[^.]+$/, '') === base);
  const seg = segs.find((s) => s.filenameBase === base);
  if (!f) {
    problems.push(`${base}: no file (status ${seg?.status}, ${seg?.missingReason ?? seg?.error ?? ''})`);
    results.push({ base, file: null, seg });
    continue;
  }
  const ext = f.split('.').pop().toLowerCase();
  const real = sniff(join(folder, f));
  const ok = real === ext || (real === 'jpg' && ext === 'jpeg');
  if (!ok) problems.push(`${f}: extension .${ext} but content is ${real}`);
  results.push({ base, file: f, bytes: statSync(join(folder, f)).size, real, seg });
}
const extra = files.filter((f) => !EXPECTED.includes(f.replace(/\.[^.]+$/, '')));
if (extra.length) problems.push(`unexpected files in the primary folder: ${extra.join(', ')}`);
const reportsDir = join(folder, 'Reports');
const expectedReports = ['Sources.csv', 'Visual_Timeline.csv', 'Attributions.txt', 'Missing_Visuals.csv', 'Project.json', 'Research_Report.html'];
const reports = existsSync(reportsDir) ? readdirSync(reportsDir) : [];
for (const r of expectedReports) if (!reports.includes(r)) problems.push(`missing report ${r}`);
if (reports.includes('Project.json') && /sk-ant-|"apiKey":\s*"[^"]/.test(readFileSync(join(reportsDir, 'Project.json'), 'utf8'))) problems.push('Project.json contains a credential');

console.log('\n=== RESULT ===');
console.log(`project status: ${project.status}; folder: ${folder}`);
for (const r of results) {
  const s = r.seg;
  const c = s?.selected;
  console.log(
    `${r.base.padEnd(5)} ${String(r.file ?? '—').padEnd(10)} ${r.real ? r.real.padEnd(4) : '    '} ${r.bytes ? `${(r.bytes / 1024).toFixed(0)}KB`.padStart(7) : '       '}  [${s?.concept?.type ?? '?'}] ${s?.concept?.subject ?? ''}  ←  ${c ? `${c.provider}: ${c.title.slice(0, 60)} (${c.rights.license})` : s?.missingReason ?? ''}`,
  );
}
console.log(`reports: ${reports.join(', ')}`);
writeFileSync(join(work, 'result.json'), JSON.stringify({ project: { ...project, log: project.log.slice(-50) }, results: results.map((r) => ({ base: r.base, file: r.file, real: r.real, bytes: r.bytes, provider: r.seg?.selected?.provider, title: r.seg?.selected?.title, license: r.seg?.selected?.rights?.license, concept: r.seg?.concept?.subject })) }, null, 2));
if (problems.length) {
  console.log('\nPROBLEMS:\n- ' + problems.join('\n- '));
  process.exit(1);
}
console.log('\nE2E PASSED: 10 primary files named 0-00 … 0-44 with verified extensions, plus all reports.');
