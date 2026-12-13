import { periodLabel, roleOf } from '../nlp/story';
import type { Project, SegmentState } from '../types';
import { formatSeconds } from '../parser/timestamps';
import { rightsLabel } from '../providers/rights';

/** Every report is generated from the persisted project state, i.e. from what was actually downloaded. */

function csvCell(v: unknown): string {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: unknown[][]): string {
  return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function researchLinks(query: string) {
  const q = encodeURIComponent(query);
  return {
    googleImages: `https://www.google.com/search?tbm=isch&q=${q}`,
    bingImages: `https://www.bing.com/images/search?q=${q}`,
    youtube: `https://www.youtube.com/results?search_query=${q}`,
    commons: `https://commons.wikimedia.org/w/index.php?search=${q}&title=Special:MediaSearch&type=image`,
  };
}

function primary(seg: SegmentState) {
  return seg.download && seg.selected ? { d: seg.download, c: seg.selected } : null;
}

export function sourcesCsv(project: Project, segs: SegmentState[]): string {
  const rows: unknown[][] = [
    [
      'Timestamp', 'Saved filename', 'Media type', 'Visual concept', 'Narration', 'Title', 'Creator', 'Provider', 'Original source URL', 'Media URL', 'License',
      'License URL', 'Rights status', 'Commercial use', 'Modification', 'Attribution required', 'Attribution', 'Downloaded at', 'SHA-256', 'Historical confidence', 'Relevance score',
      'Identity verification', 'Period note', 'Found via', 'Gap recovered', 'Chosen by user',
    ],
  ];
  for (const s of segs) {
    const p = primary(s);
    if (!p) continue;
    rows.push([
      s.timestamp, p.d.savedName, p.d.mime, s.concept?.subject, s.text, p.c.title, p.c.creator, p.c.provider, p.c.sourcePageUrl, p.d.sourceUrl, p.c.rights.license,
      p.c.rights.licenseUrl, rightsLabel(p.c.rights), p.c.rights.commercialUse, p.c.rights.modification, p.c.rights.attributionRequired ? 'yes' : 'no', p.c.rights.attributionText,
      p.d.downloadedAt, p.d.sha256, s.historicalConfidence, p.c.score,
      p.c.verification?.detail ?? '', p.c.periodNote ?? '', p.c.origin ?? p.c.query ?? '', s.recovered ? 'yes' : '', s.userLocked ? 'yes' : '',
    ]);
    for (const a of s.alternatives) rows.push([s.timestamp, `Alternatives/${a.savedName}`, a.mime, 'alternative', '', '', '', a.candidateId.split(':')[0], '', a.sourceUrl, '', '', '', '', '', '', '', a.downloadedAt, a.sha256, '', '']);
  }
  return toCsv(rows);
}

export function timelineCsv(project: Project, segs: SegmentState[]): string {
  const rows: unknown[][] = [
    ['Timestamp', 'Start (s)', 'End (s)', 'Duration (s)', 'Duration is estimated', 'Saved filename', 'Visual type', 'Media kind', 'Clip length (s)', 'Covers placement', 'Suggested display (s)', 'Status', 'Narration', 'Visual concept', 'Concept rationale', 'Scene', 'Scene focus', 'Role in scene', 'Story period', 'Category'],
  ];
  for (const s of segs) {
    const p = primary(s);
    const clip = p?.c.kind === 'video' ? p.c.durationSec : undefined;
    rows.push([
      s.timestamp, s.seconds, s.endSeconds ?? '', s.duration ?? '', s.durationEstimated ? 'yes' : 'no', p?.d.savedName ?? '', s.concept?.type ?? '', p ? (s.concept?.graphic ? 'graphic' : p.c.kind) : '',
      clip ?? '', clip === undefined ? '' : s.duration && clip >= s.duration ? 'yes' : clip ? 'no — shorter than placement' : 'unknown', p?.c.kind === 'image' || s.concept?.graphic ? s.duration ?? '' : '', s.status,
      s.text, s.concept?.subject ?? '', s.concept?.rationale ?? '',
      s.plan?.story ? s.plan.story.sceneId + 1 : '', s.plan?.story?.focusName ?? '', s.concept ? roleOf(s.concept) : '', periodLabel(s.plan?.story?.period), s.category ?? '',
    ]);
  }
  return toCsv(rows);
}

export function missingCsv(project: Project, segs: SegmentState[]): string {
  const rows: unknown[][] = [['Timestamp', 'Narration', 'Visual concept', 'Reason', 'Passes run', 'Manual review links (unclear rights)', 'Google Images', 'Bing Images', 'YouTube']];
  for (const s of segs) {
    if (s.download) continue;
    const q = s.concept?.queries.exact[0] ?? s.concept?.subject ?? s.text.slice(0, 60);
    const l = researchLinks(q);
    rows.push([s.timestamp, s.text, s.concept?.subject ?? '', s.missingReason ?? s.error ?? s.status, s.passesRun.join(' > '), s.reviewLinks.map((r) => r.sourcePageUrl).join(' | '), l.googleImages, l.bingImages, l.youtube]);
  }
  return toCsv(rows);
}

export function researchLinksCsv(project: Project, segs: SegmentState[]): string {
  const rows: unknown[][] = [['Timestamp', 'Query', 'Google Images', 'Bing Images', 'YouTube', 'Wikimedia Commons', 'Unclear-rights references']];
  for (const s of segs) {
    const q = s.concept?.queries.exact[0] ?? s.concept?.subject ?? '';
    if (!q) continue;
    const l = researchLinks(q);
    rows.push([s.timestamp, q, l.googleImages, l.bingImages, l.youtube, l.commons, s.reviewLinks.map((r) => `${r.title} <${r.sourcePageUrl}> [${r.rights.license}]`).join(' | ')]);
  }
  return toCsv(rows);
}

export function attributionsTxt(project: Project, segs: SegmentState[]): string {
  const lines = [`Attributions — ${project.title}`, `Generated by Shahroz Visual Hunter on ${new Date().toISOString()}`, ''];
  const needed = segs.filter((s) => primary(s));
  const required = needed.filter((s) => s.selected!.rights.attributionRequired);
  lines.push('MEDIA REQUIRING ATTRIBUTION (paste into your video description):', '');
  if (!required.length) lines.push('  (none)');
  for (const s of required) lines.push(`${s.download!.savedName}: ${s.selected!.rights.attributionText}`);
  lines.push('', 'ALL OTHER SOURCES (attribution not required, listed for your records):', '');
  for (const s of needed.filter((x) => !x.selected!.rights.attributionRequired)) lines.push(`${s.download!.savedName}: ${s.selected!.rights.attributionText}`);
  if (required.some((s) => s.selected!.rights.status === 'cc_by_sa')) {
    lines.push('', 'Note: CC BY-SA items require adaptations of the image itself to be shared under the same license.');
  }
  return lines.join('\r\n') + '\r\n';
}

export function projectJson(project: Project, segs: SegmentState[]): string {
  return JSON.stringify(
    {
      project: { ...project, settings: { ...project.settings, keys: undefined, ai: { ...project.settings.ai, apiKey: undefined } } },
      segments: segs.map((s) => ({ ...s, candidates: s.candidates.slice(0, 8) })),
    },
    null,
    1,
  );
}

function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

export function researchReportHtml(project: Project, segs: SegmentState[]): string {
  const st = project.stats;
  const ctx = project.context;
  const rows = segs
    .map((s) => {
      const p = primary(s);
      return `<tr class="${p ? 'ok' : 'miss'}"><td class="ts">${esc(s.timestamp)}</td><td>${esc(s.text)}</td><td><b>${esc(s.concept?.subject ?? '—')}</b><br><small>${esc(s.concept?.type ?? '')} · ${esc(
        s.concept?.rationale ?? '',
      )}</small>${s.plan?.story ? `<br><small>Scene ${s.plan.story.sceneId + 1}${s.plan.story.focusName ? ` · ${esc(s.plan.story.focusName)}` : ''} · ${esc(periodLabel(s.plan.story.period))}</small>` : ''}${
        p?.c.verification ? `<br><small>✔ ${esc(p.c.verification.detail)}</small>` : ''
      }${p?.c.periodNote ? `<br><small>⚠ ${esc(p.c.periodNote)}</small>` : ''}${s.recovered ? '<br><small>Recovered automatically</small>' : ''}</td><td>${p ? `<a href="../${esc(p.d.savedName)}">${esc(p.d.savedName)}</a>` : '<span class="m">missing</span>'}</td><td>${
        p ? `<a href="${esc(p.c.sourcePageUrl)}">${esc(p.c.title.slice(0, 80))}</a><br><small>${esc(p.c.provider)}</small>` : esc(s.missingReason ?? '')
      }</td><td>${p ? esc(rightsLabel(p.c.rights)) : ''}</td><td>${p?.c.score?.toFixed(2) ?? ''}</td></tr>`;
    })
    .join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(project.title)} — Research Report</title>
<style>body{font:14px/1.45 system-ui,Segoe UI,Arial,sans-serif;background:#111318;color:#e9e9ee;margin:32px}h1{font-size:24px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #2a2d35;padding:8px;vertical-align:top;text-align:left}th{color:#9c9c9c;font-weight:600}tr.miss td{background:#2a1c1c}.ts{font-variant-numeric:tabular-nums;white-space:nowrap;font-weight:700}a{color:#79b4f5}small{color:#9c9c9c}.m{color:#ff8a8a;font-weight:600}.kpi{display:flex;gap:24px;flex-wrap:wrap;margin:16px 0}.kpi div{background:#1b1e25;padding:12px 16px;border-radius:8px}.kpi b{display:block;font-size:22px}</style></head><body>
<h1>${esc(project.title)}</h1>
<p>Main topic: <b>${esc(ctx?.mainTopic)}</b> · Niche: ${esc(ctx?.niche)} · Tone: ${esc(ctx?.tone)} · Period: ${esc(ctx?.period.from ?? '?')}–${esc(ctx?.period.to ?? '?')}${ctx?.aiAssisted ? ' · AI-assisted planning' : ' · Local rule-based planning'}</p>
<div class="kpi"><div><b>${st.total}</b>timestamps</div><div><b>${st.images + st.videos}</b>licensed media</div><div><b>${st.titleCards ?? 0}</b>text cards</div><div><b>${st.recovered ?? 0}</b>gaps recovered</div><div><b>${st.downloaded}</b>downloaded</div><div><b>${st.missing}</b>missing</div><div><b>${st.duplicatesRejected}</b>duplicates rejected</div><div><b>${st.images}</b>images</div><div><b>${st.videos}</b>videos</div><div><b>${st.maps}</b>maps</div><div><b>${st.charts}</b>charts/graphics</div></div>
<p><small>Relevance scores are computed from source metadata (titles, descriptions, tags, dates, locations) — image pixels are not analysed for content.</small></p>
<h2>Key entities</h2><p>${(ctx?.entities ?? [])
    .slice(0, 20)
    .map((e) => `${esc(e.name)} <small>(${esc(e.kind)}${e.wikidataId ? `, <a href="https://www.wikidata.org/wiki/${esc(e.wikidataId)}">${esc(e.wikidataId)}</a>` : ''})</small>`)
    .join(' · ')}</p>
<h2>Visual timeline</h2><table><tr><th>Time</th><th>Narration</th><th>Concept</th><th>File</th><th>Source</th><th>Rights</th><th>Score</th></tr>${rows}</table>
<p><small>Generated ${esc(new Date().toISOString())} · Duration of the final segment ${segs.length ? (segs[segs.length - 1].durationEstimated ? 'is estimated' : 'is exact') : ''} · total ${esc(formatSeconds(project.parse.totalDuration ?? 0))}</small></p>
</body></html>`;
}

export function allReports(project: Project, segs: SegmentState[]): { name: string; mime: string; content: string }[] {
  const out = [
    { name: 'Sources.csv', mime: 'text/csv', content: sourcesCsv(project, segs) },
    { name: 'Visual_Timeline.csv', mime: 'text/csv', content: timelineCsv(project, segs) },
    { name: 'Attributions.txt', mime: 'text/plain', content: attributionsTxt(project, segs) },
    { name: 'Missing_Visuals.csv', mime: 'text/csv', content: missingCsv(project, segs) },
    { name: 'Project.json', mime: 'application/json', content: projectJson(project, segs) },
    { name: 'Research_Report.html', mime: 'text/html', content: researchReportHtml(project, segs) },
  ];
  if (project.settings.downloadMode === 'research_links') out.push({ name: 'Research_Links.csv', mime: 'text/csv', content: researchLinksCsv(project, segs) });
  return out;
}
