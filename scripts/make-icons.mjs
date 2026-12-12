// Renders the extension icon (an SVG drawn here) to PNG sizes with the pre-installed Chromium.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'public/icons');
mkdirSync(out, { recursive: true });

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f08a3a"/><stop offset="1" stop-color="#c94c12"/></linearGradient></defs>
  <rect width="128" height="128" rx="28" fill="#15171c"/>
  <rect x="6" y="6" width="116" height="116" rx="24" fill="none" stroke="url(#g)" stroke-width="6"/>
  <rect x="26" y="36" width="76" height="52" rx="8" fill="none" stroke="#efefef" stroke-width="7"/>
  <path d="M32 82 L54 58 L68 72 L78 62 L96 82 Z" fill="url(#g)"/>
  <circle cx="84" cy="50" r="6" fill="#efefef"/>
  <path d="M64 94 v18 M56 104 l8 8 l8 -8" stroke="url(#g)" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const page = await browser.newPage();
for (const size of [16, 32, 48, 128]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.screenshot({ path: resolve(out, `icon${size}.png`), omitBackground: true });
}
await browser.close();
console.log('icons written to', out);
