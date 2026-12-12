import { geoAlbersUsa, geoContains, geoMercator, geoNaturalEarth1, geoPath, type GeoProjection } from 'd3-geo';
import { feature } from 'topojson-client';
import type { FeatureCollection, Feature, Geometry } from 'geojson';
import statesTopo from 'us-atlas/states-10m.json';
import worldTopo from 'world-atlas/countries-110m.json';
import type { GeoPoint, GraphicSpec } from '../types';

/**
 * Original documentary graphics drawn on a canvas. Every value, place and label comes from
 * the narration or a cited data source (Wikidata coordinates, Natural Earth boundaries).
 * Palette: dark surface #191919, text #efefef / #9c9c9c, series blue #338ced and orange #e76624
 * (adjacent pair validated for colour-vision deficiency on the dark surface).
 */

export const PALETTE = {
  surface: '#191919',
  surface2: '#222428',
  land: '#2c2f35',
  border: '#191919',
  text: '#efefef',
  text2: '#9c9c9c',
  grid: '#3a3d44',
  series: ['#338ced', '#e76624', '#00a888', '#d28e05'],
};

type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

export interface GraphicResult {
  sources: string[];
  description: string;
}

let statesFc: FeatureCollection | null = null;
let worldFc: FeatureCollection | null = null;
function states(): FeatureCollection {
  return (statesFc ??= feature(statesTopo as any, (statesTopo as any).objects.states) as unknown as FeatureCollection);
}
function world(): FeatureCollection {
  return (worldFc ??= feature(worldTopo as any, (worldTopo as any).objects.countries) as unknown as FeatureCollection);
}

const FONT = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';

function wrap(ctx: Ctx, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

function frame(ctx: Ctx, W: number, H: number, u: number, title: string, footer: string) {
  ctx.fillStyle = PALETTE.surface;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = PALETTE.text;
  ctx.font = `600 ${Math.round(52 * u)}px ${FONT}`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const lines = wrap(ctx, title, W - 160 * u).slice(0, 2);
  lines.forEach((l, i) => ctx.fillText(l, 80 * u, (110 + i * 62) * u));
  ctx.fillStyle = PALETTE.text2;
  ctx.font = `400 ${Math.round(22 * u)}px ${FONT}`;
  wrap(ctx, footer, W - 160 * u)
    .slice(0, 2)
    .forEach((l, i, arr) => ctx.fillText(l, 80 * u, H - (40 + (arr.length - 1 - i) * 30) * u));
  return (110 + (lines.length - 1) * 62 + 40) * u; // top of the content area
}

function roundRectTop(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h);
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
}

function drawMap(ctx: Ctx, W: number, H: number, u: number, places: GeoPoint[], title: string): GraphicResult {
  const top = frame(ctx, W, H, u, title, '');
  const bottom = H - 100 * u;
  const allUS = places.every((p) => p.lat > 18 && p.lat < 72 && p.lon > -170 && p.lon < -64);
  const area: [[number, number], [number, number]] = [
    [80 * u, top],
    [W - 80 * u, bottom],
  ];
  let fc: FeatureCollection;
  let projection: GeoProjection;
  const sources = ['Boundaries: Natural Earth (public domain) via us-atlas / world-atlas'];
  if (allUS) {
    fc = states();
    projection = geoAlbersUsa().fitExtent(area, fc as any) as unknown as GeoProjection;
  } else {
    fc = world();
    const lats = places.map((p) => p.lat);
    const lons = places.map((p) => p.lon);
    const pad = Math.max(8, (Math.max(...lats) - Math.min(...lats)) * 0.4, (Math.max(...lons) - Math.min(...lons)) * 0.3);
    const bbox: Feature<Geometry> = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [Math.min(...lons) - pad, Math.max(-80, Math.min(...lats) - pad)],
            [Math.max(...lons) + pad, Math.max(-80, Math.min(...lats) - pad)],
            [Math.max(...lons) + pad, Math.min(84, Math.max(...lats) + pad)],
            [Math.min(...lons) - pad, Math.min(84, Math.max(...lats) + pad)],
            [Math.min(...lons) - pad, Math.max(-80, Math.min(...lats) - pad)],
          ],
        ],
      },
    };
    projection = (places.length > 1 && Math.max(...lons) - Math.min(...lons) > 100 ? geoNaturalEarth1() : geoMercator()).fitExtent(area, bbox as any);
  }
  const path = geoPath(projection, ctx as any);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top - 10 * u, W, bottom - top + 20 * u);
  ctx.clip();

  // Highlight regions containing (or named for) each place.
  const highlightOf = new Map<Feature, number>();
  places.forEach((p, i) => {
    for (const f of fc.features) {
      const name = String((f.properties as any)?.name ?? '');
      if ((p.highlight && p.highlight.includes(name)) || (!p.highlight && geoContains(f as any, [p.lon, p.lat]))) {
        if (!highlightOf.has(f)) highlightOf.set(f, i);
      }
    }
  });
  for (const f of fc.features) {
    ctx.beginPath();
    path(f as any);
    const hi = highlightOf.get(f);
    ctx.fillStyle = hi === undefined ? PALETTE.land : PALETTE.series[hi % PALETTE.series.length] + '59';
    ctx.fill();
    ctx.strokeStyle = PALETTE.border;
    ctx.lineWidth = 2 * u;
    ctx.stroke();
  }
  ctx.restore();

  // Markers with direct labels (text in text ink; colour only on the mark).
  places.forEach((p, i) => {
    const xy = projection([p.lon, p.lat]);
    if (!xy) return;
    const [x, y] = xy;
    const color = PALETTE.series[i % PALETTE.series.length];
    ctx.beginPath();
    ctx.arc(x, y, 14 * u, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 4 * u;
    ctx.strokeStyle = PALETTE.surface;
    ctx.stroke();
    ctx.font = `600 ${Math.round(40 * u)}px ${FONT}`;
    const tw = ctx.measureText(p.name).width;
    const right = x + 30 * u + tw < W - 60 * u;
    const lx = right ? x + 28 * u : x - 28 * u - tw;
    ctx.fillStyle = 'rgba(25,25,25,0.78)';
    ctx.fillRect(lx - 12 * u, y - 34 * u, tw + 24 * u, 50 * u);
    ctx.fillStyle = PALETTE.text;
    ctx.textAlign = 'left';
    ctx.fillText(p.name, lx, y + 4 * u);
    if (!sources.some((s) => s.includes(p.source))) sources.push(`${p.name}: ${p.source}`);
  });
  ctx.fillStyle = PALETTE.text2;
  ctx.font = `400 ${Math.round(22 * u)}px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.fillText(sources.join(' · '), 80 * u, H - 40 * u, W - 160 * u);
  return { sources, description: `Map of ${places.map((p) => p.name).join(', ')}` };
}

function drawTimeline(ctx: Ctx, W: number, H: number, u: number, events: { year: number; label: string }[], title: string): GraphicResult {
  const top = frame(ctx, W, H, u, title, 'Dates and descriptions as stated in the narration');
  const y = top + (H - top - 100 * u) / 2;
  const x0 = 140 * u;
  const x1 = W - 140 * u;
  ctx.strokeStyle = PALETTE.grid;
  ctx.lineWidth = 2 * u;
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x1, y);
  ctx.stroke();
  const ys = events.map((e) => e.year);
  const min = Math.min(...ys);
  const max = Math.max(...ys);
  const span = Math.max(1, max - min);
  const slot = (x1 - x0) / Math.max(1, events.length);
  events.forEach((e, i) => {
    // Proportional placement when spread allows, otherwise even spacing.
    const prop = x0 + ((e.year - min) / span) * (x1 - x0);
    const even = x0 + slot * (i + 0.5);
    const x = events.length <= 3 ? prop : even;
    ctx.beginPath();
    ctx.arc(x, y, 12 * u, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.series[0];
    ctx.fill();
    ctx.lineWidth = 4 * u;
    ctx.strokeStyle = PALETTE.surface;
    ctx.stroke();
    ctx.fillStyle = PALETTE.text;
    ctx.textAlign = 'center';
    ctx.font = `700 ${Math.round(48 * u)}px ${FONT}`;
    ctx.fillText(e.year < 0 ? `${-e.year} BC` : String(e.year), x, y - 40 * u);
    ctx.fillStyle = PALETTE.text2;
    ctx.font = `400 ${Math.round(24 * u)}px ${FONT}`;
    wrap(ctx, e.label, Math.min(slot - 30 * u, 520 * u))
      .slice(0, 4)
      .forEach((l, j) => ctx.fillText(l, x, y + (60 + j * 32) * u));
  });
  return { sources: ['Narration script'], description: `Timeline ${min}–${max}` };
}

function drawBars(ctx: Ctx, W: number, H: number, u: number, bars: { label: string; value: number }[], title: string, unit = ''): GraphicResult {
  const top = frame(ctx, W, H, u, title, 'Values as stated in the narration');
  const left = 160 * u;
  const right = W - 160 * u;
  const base = H - 170 * u;
  const height = base - top - 70 * u;
  const max = Math.max(...bars.map((b) => b.value), 1);
  const gap = 2 * u;
  const bw = Math.min(220 * u, (right - left) / bars.length - 60 * u);
  ctx.strokeStyle = PALETTE.grid;
  ctx.lineWidth = 2 * u;
  ctx.beginPath();
  ctx.moveTo(left, base);
  ctx.lineTo(right, base);
  ctx.stroke();
  bars.forEach((b, i) => {
    const cx = left + ((right - left) / bars.length) * (i + 0.5);
    const h = (b.value / max) * height;
    ctx.fillStyle = PALETTE.series[0];
    roundRectTop(ctx, cx - bw / 2 + gap, base - h, bw - gap * 2, h, 4 * u);
    ctx.fill();
    ctx.fillStyle = PALETTE.text;
    ctx.textAlign = 'center';
    ctx.font = `600 ${Math.round(40 * u)}px ${FONT}`;
    ctx.fillText(`${b.value.toLocaleString('en-US')}${unit ? ` ${unit}` : ''}`, cx, base - h - 18 * u);
    ctx.fillStyle = PALETTE.text2;
    ctx.font = `400 ${Math.round(30 * u)}px ${FONT}`;
    ctx.fillText(b.label, cx, base + 44 * u);
  });
  return { sources: ['Narration script'], description: `Bar chart of ${bars.length} stated values` };
}

function drawComparison(ctx: Ctx, W: number, H: number, u: number, left: string, right: string, caption: string, title: string): GraphicResult {
  const top = frame(ctx, W, H, u, title, 'Names and wording from the narration');
  const portrait = H > W;
  const pw = portrait ? W - 160 * u : (W - 160 * u - 120 * u) / 2;
  const ph = portrait ? (H - top - 420 * u) / 2 : Math.min(420 * u, H - top - 360 * u);
  const boxes = portrait
    ? [
        { x: 80 * u, y: top + 20 * u },
        { x: 80 * u, y: top + 20 * u + ph + 100 * u },
      ]
    : [
        { x: 80 * u, y: top + 40 * u },
        { x: 80 * u + pw + 120 * u, y: top + 40 * u },
      ];
  [left, right].forEach((name, i) => {
    const b = boxes[i];
    ctx.fillStyle = PALETTE.surface2;
    ctx.fillRect(b.x, b.y, pw, ph);
    ctx.fillStyle = PALETTE.series[i];
    ctx.fillRect(b.x, b.y, pw, 8 * u);
    ctx.fillStyle = PALETTE.text;
    ctx.textAlign = 'center';
    ctx.font = `700 ${Math.round(64 * u)}px ${FONT}`;
    const lines = wrap(ctx, name, pw - 80 * u).slice(0, 3);
    lines.forEach((l, j) => ctx.fillText(l, b.x + pw / 2, b.y + ph / 2 - ((lines.length - 1) * 72 * u) / 2 + j * 72 * u + 20 * u));
  });
  ctx.fillStyle = PALETTE.text2;
  ctx.font = `600 ${Math.round(44 * u)}px ${FONT}`;
  ctx.textAlign = 'center';
  if (portrait) ctx.fillText('vs', W / 2, boxes[1].y - 34 * u);
  else ctx.fillText('vs', W / 2, boxes[0].y + ph / 2 + 16 * u);
  ctx.font = `italic 400 ${Math.round(30 * u)}px ${FONT}`;
  const capTop = (portrait ? boxes[1].y + ph : boxes[0].y + ph) + 70 * u;
  wrap(ctx, `“${caption}”`, W - 240 * u)
    .slice(0, 3)
    .forEach((l, j) => ctx.fillText(l, W / 2, capTop + j * 40 * u));
  return { sources: ['Narration script'], description: `Comparison: ${left} vs ${right}` };
}

function drawStat(ctx: Ctx, W: number, H: number, u: number, value: string, caption: string, title: string): GraphicResult {
  frame(ctx, W, H, u, title, 'Figure as stated in the narration');
  ctx.fillStyle = PALETTE.text;
  ctx.textAlign = 'center';
  ctx.font = `800 ${Math.round(220 * u)}px ${FONT}`;
  ctx.fillText(value, W / 2, H / 2 + 40 * u, W - 200 * u);
  ctx.fillStyle = PALETTE.series[0];
  ctx.fillRect(W / 2 - 80 * u, H / 2 + 90 * u, 160 * u, 6 * u);
  ctx.fillStyle = PALETTE.text2;
  ctx.font = `400 ${Math.round(36 * u)}px ${FONT}`;
  wrap(ctx, caption, W - 400 * u)
    .slice(0, 3)
    .forEach((l, j) => ctx.fillText(l, W / 2, H / 2 + (170 + j * 48) * u));
  return { sources: ['Narration script'], description: `Figure: ${value}` };
}

function drawTitleCard(ctx: Ctx, W: number, H: number, u: number, heading: string, subject: string, quote: string): GraphicResult {
  frame(ctx, W, H, u, heading, 'Text card generated from the narration script (no external data)');
  ctx.textAlign = 'center';
  ctx.fillStyle = PALETTE.text;
  ctx.font = `800 ${Math.round(84 * u)}px ${FONT}`;
  const sub = wrap(ctx, subject, W - 320 * u).slice(0, 3);
  const top = H / 2 - ((sub.length - 1) * 96 * u) / 2 - 60 * u;
  sub.forEach((l, i) => ctx.fillText(l, W / 2, top + i * 96 * u));
  const lineY = top + (sub.length - 1) * 96 * u + 50 * u;
  ctx.fillStyle = PALETTE.series[1];
  ctx.fillRect(W / 2 - 70 * u, lineY, 140 * u, 6 * u);
  ctx.fillStyle = PALETTE.text2;
  ctx.font = `italic 400 ${Math.round(38 * u)}px ${FONT}`;
  wrap(ctx, `“${quote}”`, W - 480 * u)
    .slice(0, 4)
    .forEach((l, j) => ctx.fillText(l, W / 2, lineY + (80 + j * 52) * u));
  return { sources: ['Narration script'], description: `Title card: ${subject}` };
}

export function graphicSize(resolution: '1080p' | '4k', aspect: 'automatic' | '16:9' | '9:16' | '1:1'): { W: number; H: number } {
  const k = resolution === '4k' ? 2 : 1;
  if (aspect === '9:16') return { W: 1080 * k, H: 1920 * k };
  if (aspect === '1:1') return { W: 1080 * k, H: 1080 * k };
  return { W: 1920 * k, H: 1080 * k };
}

export function renderGraphic(ctx: Ctx, W: number, H: number, spec: GraphicSpec): GraphicResult {
  const u = Math.min(W, H) / 1080;
  ctx.textBaseline = 'alphabetic';
  switch (spec.kind) {
    case 'locator_map':
    case 'comparison_map':
      return drawMap(ctx, W, H, u, spec.places, spec.title);
    case 'timeline':
      return drawTimeline(ctx, W, H, u, spec.events, spec.title);
    case 'bar_chart':
      return drawBars(ctx, W, H, u, spec.bars, spec.title, spec.unit);
    case 'comparison':
      return drawComparison(ctx, W, H, u, spec.left, spec.right, spec.caption, spec.title);
    case 'stat_card':
      return drawStat(ctx, W, H, u, spec.value, spec.caption, spec.title);
    case 'title_card':
      return drawTitleCard(ctx, W, H, u, spec.heading, spec.subject, spec.quote);
  }
}
