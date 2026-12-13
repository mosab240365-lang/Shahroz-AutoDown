import { downloadZip } from 'client-zip';
import type { Candidate, DownloadRecord, GraphicSpec, Project, SecretsPayload, SegmentState, Settings, VisualConcept } from '../shared/types';
import { db, IdbCache } from '../shared/db/idb';
import { setHttpCache, httpFetch } from '../shared/http';
import { buildGlobalContext } from '../shared/nlp/context';
import { planSegments } from '../shared/nlp/planner';
import { buildStream } from '../shared/nlp/entities';
import { resolveEntity } from '../shared/knowledge/wikidata';
import { wikipediaSummary } from '../shared/knowledge/wikipedia';
import { recordPick, researchSegment, type ResearchDeps, type ResearchState } from '../shared/engine/research';
import { needsRecovery, recoverSegment } from '../shared/engine/recovery';
import { conceptCategory, pickCategories, roleOf } from '../shared/nlp/story';
import { contentTerms, normalizeKey, uniq } from '../shared/nlp/text';
import { PROVIDERS, providerById } from '../shared/providers/registry';
import { depthProfile, targetWidth } from '../shared/settings';
import { filenameFor } from '../shared/parser/timestamps';
import { normalizeMediaUrl, hamming, nearDuplicateThreshold, sha256Hex } from '../shared/dedupe/hash';
import { analyzeImage, dhashOfBlob, ensureEditorFriendlyImage } from '../shared/media/convert';
import { ROOT_FOLDER, sniffFormat } from '../shared/media/verify';
import { graphicSize, renderGraphic } from '../shared/graphics/render';
import { allReports } from '../shared/reports/reports';
import { aiSceneToConcept, planWithAi } from '../shared/ai/llm';
import { makeRights } from '../shared/providers/rights';
import { computeStats } from '../shared/stats';
import { MIN_LONG_SIDE } from '../shared/rank/score';

setHttpCache(new IdbCache());

type Sw = { type: string; [k: string]: unknown };
function sw<T = any>(msg: Sw): Promise<T> {
  return chrome.runtime.sendMessage(msg) as Promise<T>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Run {
  abort: AbortController;
  pause: boolean;
  cancel: boolean;
}

const runs = new Map<string, Run>();
let secrets: SecretsPayload = { keys: {}, ai: { enabled: false, consent: false, provider: 'anthropic' } };

async function broadcast(project: Project, segmentIndex?: number, message?: string) {
  try {
    await chrome.runtime.sendMessage({ type: 'progress', projectId: project.id, status: project.status, stats: project.stats, segmentIndex, message });
  } catch {
    /* no dashboard open */
  }
}

async function log(project: Project, level: 'info' | 'warn' | 'error', msg: string) {
  project.log = [...project.log.slice(-300), { t: new Date().toISOString(), level, msg }];
}

// ------------------------------------------------------------------ downloads

async function waitForDownload(id: number, timeoutMs: number): Promise<{ bytes: number; filename: string }> {
  const start = Date.now();
  for (;;) {
    const st = await sw<{ state?: string; error?: string; bytes?: number; filename?: string }>({ type: 'sw:downloadState', id });
    if (st.state === 'complete') return { bytes: st.bytes ?? 0, filename: st.filename ?? '' };
    if (st.state === 'interrupted') throw new Error(`Download interrupted (${st.error ?? 'unknown'})`);
    if (!st.state) throw new Error('Download disappeared');
    if (Date.now() - start > timeoutMs) {
      await sw({ type: 'sw:cancel', id });
      throw new Error('Download timed out');
    }
    await sleep(600);
  }
}

async function saveBlob(blob: Blob, relPath: string): Promise<{ id: number; bytes: number }> {
  const url = URL.createObjectURL(blob);
  try {
    const r = await sw<{ id?: number; error?: string }>({ type: 'sw:download', url, filename: relPath });
    if (!r?.id) throw new Error(r?.error ?? 'Download could not start');
    const done = await waitForDownload(r.id, 5 * 60_000);
    return { id: r.id, bytes: done.bytes || blob.size };
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

async function saveUrl(url: string, relPath: string, timeoutMs: number): Promise<{ id: number; bytes: number }> {
  const r = await sw<{ id?: number; error?: string }>({ type: 'sw:download', url, filename: relPath });
  if (!r?.id) throw new Error(r?.error ?? 'Download could not start');
  const done = await waitForDownload(r.id, timeoutMs);
  return { id: r.id, bytes: done.bytes };
}

/** Read only the first bytes of a remote file to verify its real format and size. */
async function probeRemote(url: string, signal: AbortSignal): Promise<{ head: Uint8Array; total?: number }> {
  const res = await httpFetch(url, { headers: { Range: 'bytes=0-1023' }, signal, retries: 2 });
  if (!res.ok && res.status !== 206) throw new Error(`HTTP ${res.status}`);
  const cr = res.headers.get('content-range');
  const total = cr ? Number(cr.split('/')[1]) : Number(res.headers.get('content-length')) || undefined;
  const reader = res.body!.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  while (n < 64) {
    const { value, done } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    n += value.length;
  }
  reader.cancel().catch(() => undefined);
  const head = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) {
    head.set(c, o);
    o += c.length;
  }
  return { head, total: res.status === 206 ? total : undefined };
}

interface Fingerprints {
  sha: Set<string>;
  dhashes: string[];
}

async function fetchLimited(url: string, maxBytes: number, signal: AbortSignal, timeoutMs = 120_000): Promise<Blob> {
  const res = await httpFetch(url, { signal, timeoutMs, retries: 1 });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching media`);
  const len = Number(res.headers.get('content-length'));
  if (len && len > maxBytes) throw new Error('File exceeds size limit');
  const blob = await res.blob();
  if (blob.size > maxBytes) throw new Error('File exceeds size limit');
  return blob;
}

async function downloadCandidate(
  project: Project,
  seg: SegmentState,
  c: Candidate,
  base: string,
  subdir: string,
  fp: Fingerprints,
  signal: AbortSignal,
): Promise<DownloadRecord> {
  const s = project.settings;
  const provider = providerById(c.provider);
  if (!provider) throw new Error(`Unknown provider ${c.provider}`);
  const maxVideo = s.maxVideoMB * 1e6;
  const resolved = await provider.resolve(c, { keys: secrets.keys, niche: project.context!.niche }, { maxBytes: maxVideo, targetWidth: targetWidth(s.imageQuality), allowWebm: s.allowWebm });
  const folder = `${ROOT_FOLDER}/${project.folderName}${subdir ? `/${subdir}` : ''}`;
  const dlName = (ext: string) => `${base}.${ext}`;

  if (c.kind === 'image') {
    const raw = await fetchLimited(resolved.url, 60e6, signal, 90_000);
    const img = await ensureEditorFriendlyImage(raw);
    if (img.width && img.height && Math.max(img.width, img.height) < MIN_LONG_SIDE && c.pass !== 'direct') throw new Error(`Resolution too low (${img.width}×${img.height})`);
    const role = seg.concept ? roleOf(seg.concept) : 'context';
    const qa = await analyzeImage(img.blob, img.format.ext, role === 'record' || role === 'geography');
    if (!qa.ok) throw new Error(`Quality control: ${qa.reason}`);
    const bytes = new Uint8Array(await img.blob.arrayBuffer());
    const sha = await sha256Hex(bytes);
    if (fp.sha.has(sha)) throw new DuplicateError('Identical file already used (SHA-256)');
    const dh = await dhashOfBlob(img.blob);
    const thr = nearDuplicateThreshold(s.duplicateProtection);
    if (dh && fp.dhashes.some((h) => hamming(h, dh) <= thr)) throw new DuplicateError('Near-duplicate of an image already used (perceptual hash)');
    if (s.storageLimitMB && project.stats.bytes + img.blob.size > s.storageLimitMB * 1e6) throw new StorageLimitError();
    const savedName = dlName(img.format.ext);
    const saved = await saveBlob(img.blob, `${folder}/${savedName}`);
    fp.sha.add(sha);
    if (dh) fp.dhashes.push(dh);
    return {
      downloadId: saved.id,
      filename: `${folder}/${savedName}`,
      savedName,
      mime: img.format.mime,
      ext: img.format.ext,
      bytes: img.blob.size,
      sha256: sha,
      dhash: dh,
      sourceUrl: resolved.url,
      downloadedAt: new Date().toISOString(),
      converted: img.converted,
      candidateId: c.id,
    };
  }

  // Video: verify the real container from its first bytes, then let Chrome stream it to disk.
  const probe = await probeRemote(resolved.url, signal);
  const fmt = sniffFormat(probe.head);
  if (!fmt || fmt.kind !== 'video') throw new Error('Remote file is not a recognised video');
  if (!fmt.editorFriendly && !s.allowWebm) throw new Error(`${fmt.ext.toUpperCase()} video skipped (WebM disabled in settings)`);
  const size = probe.total ?? resolved.bytes;
  if (size && size > maxVideo) throw new Error(`Video is ${Math.round(size / 1e6)} MB, above the ${s.maxVideoMB} MB limit`);
  if (s.storageLimitMB && size && project.stats.bytes + size > s.storageLimitMB * 1e6) throw new StorageLimitError();
  const thumbHash = c.thumbnailUrl ? await thumbDhash(c.thumbnailUrl, signal) : undefined;
  const thr = nearDuplicateThreshold(s.duplicateProtection);
  if (thumbHash && fp.dhashes.some((h) => hamming(h, thumbHash) <= thr)) throw new DuplicateError('Video poster frame matches footage already used');
  const savedName = dlName(fmt.ext);
  const saved = await saveUrl(resolved.url, `${folder}/${savedName}`, 30 * 60_000);
  if (thumbHash) fp.dhashes.push(thumbHash);
  c.durationSec = resolved.durationSec ?? c.durationSec;
  return {
    downloadId: saved.id,
    filename: `${folder}/${savedName}`,
    savedName,
    mime: fmt.mime,
    ext: fmt.ext,
    bytes: saved.bytes || size || 0,
    dhash: thumbHash,
    sourceUrl: resolved.url,
    downloadedAt: new Date().toISOString(),
    candidateId: c.id,
  };
}

class DuplicateError extends Error {}
class StorageLimitError extends Error {
  constructor() {
    super('Project storage limit reached');
  }
}

async function thumbDhash(url: string, signal: AbortSignal): Promise<string | undefined> {
  try {
    const res = await httpFetch(url, { signal, retries: 1, timeoutMs: 20_000 });
    if (!res.ok) return undefined;
    return await dhashOfBlob(await res.blob());
  } catch {
    return undefined;
  }
}

async function renderGraphicBlob(project: Project, seg: SegmentState): Promise<{ blob: Blob; sources: string[] }> {
  const { W, H } = graphicSize(project.settings.graphicResolution, project.settings.aspectRatio);
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d')!;
  const res = renderGraphic(ctx, W, H, seg.concept!.graphic!);
  return { blob: await canvas.convertToBlob({ type: 'image/png' }), sources: res.sources };
}

function graphicCandidate(project: Project, seg: SegmentState, sources: string[]): Candidate {
  const title = seg.concept!.subject;
  return {
    id: `generated:${project.id}:${seg.index}`,
    provider: 'generated',
    assetId: `${seg.index}`,
    kind: 'image',
    title,
    description: seg.concept!.rationale,
    tags: [],
    creator: 'Shahroz Visual Hunter (generated)',
    sourcePageUrl: sources.join(' | '),
    thumbnailUrl: '',
    rights: makeRights({ status: 'generated', license: 'Original graphic generated from cited data', commercialUse: 'yes', modification: 'yes', attributionRequired: false, notes: sources.join('; ') }, 'Shahroz Visual Hunter', title, sources.join(' | ')),
    credibility: 0.8,
    query: '',
    pass: 'generated',
    score: 1,
    eligible: true,
  };
}

// ------------------------------------------------------------------ project run

async function prepare(project: Project, segs: SegmentState[], signal: AbortSignal) {
  if (!project.context) {
    await log(project, 'info', 'Analysing the complete script');
    const depth = depthProfile(project.settings.searchDepth);
    const { context } = await buildGlobalContext(
      project.title,
      { segments: segs, preamble: project.parse.preamble },
      { resolveEntity, topicSummary: wikipediaSummary },
      {
        maxLookups: depth.lookups,
        signal,
        onProgress: (m) => {
          project.stats.currentSubject = m;
          void broadcast(project);
        },
      },
    );
    project.context = context;
    await db.putProject(project);
  }
  if (segs.some((s) => !s.plan)) {
    const stream = buildStream(segs);
    const plans = planSegments({ segments: segs, stream, context: project.context!, settings: project.settings });
    if (secrets.ai.enabled && secrets.ai.consent && secrets.ai.apiKey) {
      try {
        await log(project, 'info', `AI planning enabled (${secrets.ai.provider}); sending narration text to the provider.`);
        const scenes = await planWithAi(secrets.ai, project.context!, segs, (m) => {
          project.stats.currentSubject = m;
          void broadcast(project);
        });
        for (const p of plans) {
          const sc = scenes.get(p.segmentIndex);
          const concept = sc ? aiSceneToConcept(sc, stream.text, project.context!) : null;
          if (concept) p.concepts.unshift(concept);
        }
        project.context!.aiAssisted = scenes.size > 0;
      } catch (e) {
        await log(project, 'warn', `AI planning failed, continuing with the free planner: ${String((e as Error).message ?? e)}`);
      }
    }
    for (const p of plans) {
      const s = segs[p.segmentIndex];
      if (!s.plan) {
        s.plan = p;
        s.concept = p.concepts[0];
      }
    }
    await db.putSegments(segs);
    await db.putProject(project);
  }
}

function researchStateFrom(segs: SegmentState[], project: Project): { rs: ResearchState; fp: Fingerprints } {
  const rs: ResearchState = { recent: [], usedIds: new Set(), usedUrls: new Set(), duplicatesRejected: project.stats.duplicatesRejected ?? 0, recentGraphics: [], recentCats: [] };
  const fp: Fingerprints = { sha: new Set(), dhashes: [] };
  for (const s of segs) {
    if (s.selected) {
      rs.recent.push(s.selected);
      rs.usedIds.add(s.selected.id);
      if (s.selected.mediaUrl) rs.usedUrls.add(normalizeMediaUrl(s.selected.mediaUrl));
      if (s.concept?.graphic) rs.recentGraphics!.push(s.concept.subjectKey);
      if (s.concept) rs.recentCats!.push(pickCategories(s.concept.graphic?.kind === 'title_card' ? { type: 'title_card' } : s.concept, s.selected));
    }
    for (const d of [s.download, ...s.alternatives]) {
      if (!d) continue;
      if (d.sha256) fp.sha.add(d.sha256);
      if (d.dhash) fp.dhashes.push(d.dhash);
      rs.usedUrls.add(normalizeMediaUrl(d.sourceUrl));
    }
  }
  return { rs, fp };
}

function depsFor(project: Project, signal: AbortSignal | undefined, seg?: SegmentState, extra: Partial<ResearchDeps> = {}): ResearchDeps {
  return {
    providers: PROVIDERS,
    pctx: { keys: secrets.keys, niche: project.context!.niche },
    settings: project.settings,
    context: project.context!,
    entities: new Map(project.context!.entities.map((e) => [e.key, e])),
    signal,
    prefs: secrets.prefs,
    excludeIds: new Set(seg?.rejectedIds ?? []),
    log: (level, msg) => void log(project, level, `${seg?.timestamp ?? ''}: ${msg}`),
    onSubject: (subj) => {
      project.stats.currentSubject = subj;
      void broadcast(project, seg?.index);
    },
    ...extra,
  };
}

async function useGraphic(project: Project, seg: SegmentState, base: string, graphic: GraphicSpec, rs?: ResearchState) {
  seg.concept = { ...seg.concept!, graphic };
  const { blob, sources } = await renderGraphicBlob(project, seg);
  const cand = graphicCandidate(project, seg, sources);
  seg.selected = cand;
  seg.selectedId = cand.id;
  seg.missingReason = undefined;
  await db.putBlob(`${project.id}/${seg.index}`, blob, { name: `${base}.png` });
  if (project.settings.downloadMode !== 'automatic') {
    seg.status = 'awaiting_download';
    finishGraphic(seg, rs);
    return;
  }
  const folder = `${ROOT_FOLDER}/${project.folderName}`;
  const old = seg.download;
  const saved = await saveBlob(blob, `${folder}/${base}.png`);
  if (old?.downloadId && old.savedName !== `${base}.png`) await sw({ type: 'sw:removeFile', id: old.downloadId });
  seg.download = {
    downloadId: saved.id,
    filename: `${folder}/${base}.png`,
    savedName: `${base}.png`,
    mime: 'image/png',
    ext: 'png',
    bytes: blob.size,
    sha256: await sha256Hex(await blob.arrayBuffer()),
    sourceUrl: `generated:${seg.index}`,
    downloadedAt: new Date().toISOString(),
    candidateId: cand.id,
  };
  seg.status = 'done';
  seg.historicalConfidence = undefined; // generated from narration/verified data, not a historical photo
  project.firstDownloadId ??= saved.id;
  finishGraphic(seg, rs);
}

function finishGraphic(seg: SegmentState, rs?: ResearchState) {
  const concept = seg.concept!.graphic?.kind === 'title_card' ? { ...seg.concept!, type: 'title_card' as const } : seg.concept!;
  seg.category = conceptCategory(concept);
  if (rs) recordPick(rs, concept);
}

async function processSegment(project: Project, segs: SegmentState[], seg: SegmentState, rs: ResearchState, fp: Fingerprints, run: Run) {
  const s = project.settings;
  const signal = run.abort.signal;
  seg.status = 'researching';
  seg.startedAt = Date.now();
  seg.attempts++;
  project.stats.currentTimestamp = seg.timestamp;
  project.stats.currentSubject = seg.concept?.subject;
  await db.putSegment(seg);
  await broadcast(project, seg.index);

  const result = await researchSegment(seg.plan!, seg.duration, depsFor(project, signal, seg), rs);
  seg.passesRun = result.passesRun;
  seg.concept = result.concept ?? seg.concept;
  seg.candidates = result.ranked.map(stripCandidate);
  seg.reviewLinks = result.review.map(stripCandidate);
  const base = filenameFor(seg, s.filenameMode, segs);

  if (result.graphic && seg.concept) {
    await useGraphic(project, seg, base, result.graphic, rs);
    return;
  }

  if (!result.ranked.length) {
    seg.status = 'missing';
    seg.missingReason = result.missingReason;
    recordPick(rs, seg.concept);
    return;
  }

  const ok = await tryDownload(project, seg, result.ranked, base, fp, rs, signal);
  if (ok === 'preview') return;
  if (!ok) {
    // Every candidate failed verification or was a duplicate: fall back to a text card made only from the narration.
    if (s.generateGraphics && s.visualPreference !== 'videos_only' && seg.concept && seg.plan) {
      const quote = seg.plan.contextText.replace(/\s+/g, ' ').trim();
      seg.concept = { ...seg.concept, type: 'title_card', rationale: 'Licensed candidates were duplicates or failed verification; generated a text card from the narration.' };
      await useGraphic(project, seg, base, { kind: 'title_card', heading: project.context!.mainTopic, subject: seg.concept.subject, quote: quote.length > 190 ? `${quote.slice(0, 189)}…` : quote }, rs);
      return;
    }
    seg.status = 'missing';
    seg.missingReason = 'Candidates found but none could be downloaded and verified';
    recordPick(rs, seg.concept);
    return;
  }

  // Optional alternatives in a separate folder
  if (s.alternatives > 0 && seg.download) {
    let n = 0;
    for (const c of result.ranked) {
      if (n >= s.alternatives || signal.aborted) break;
      if (c.id === seg.selectedId || rs.usedIds.has(c.id)) continue;
      try {
        const rec = await downloadCandidate(project, seg, c, `${base}_alt${n + 1}`, 'Alternatives', fp, signal);
        seg.alternatives.push(rec);
        n++;
      } catch (e) {
        if (e instanceof StorageLimitError) break;
      }
    }
  }
}

/**
 * Downloads the best candidate that passes verification, quality control and duplicate checks.
 * Keeps the timestamp's filename; removes the previous file when its extension differs.
 */
async function tryDownload(project: Project, seg: SegmentState, ranked: Candidate[], base: string, fp: Fingerprints, rs: ResearchState, signal: AbortSignal): Promise<boolean | 'preview'> {
  const s = project.settings;
  const started = Date.now();
  let attempts = 0;
  for (const c of ranked) {
    if (signal.aborted || attempts >= 6 || (attempts >= 2 && Date.now() - started > 240_000)) break;
    attempts++;
    if (s.downloadMode !== 'automatic') {
      const th = c.thumbnailUrl ? await thumbDhash(c.thumbnailUrl, signal) : undefined;
      if (th && fp.dhashes.some((h) => hamming(h, th) <= nearDuplicateThreshold(s.duplicateProtection))) {
        rs.duplicatesRejected++;
        continue;
      }
      if (th) fp.dhashes.push(th);
      select(seg, c, rs);
      seg.status = 'awaiting_download';
      return 'preview';
    }
    try {
      seg.status = 'downloading';
      await db.putSegment(seg);
      await broadcast(project, seg.index);
      const old = seg.download;
      const rec = await downloadCandidate(project, seg, c, base, '', fp, signal);
      if (old?.downloadId && old.savedName !== rec.savedName) await sw({ type: 'sw:removeFile', id: old.downloadId });
      select(seg, c, rs);
      seg.download = rec;
      seg.status = 'done';
      seg.missingReason = undefined;
      seg.error = undefined;
      project.firstDownloadId ??= rec.downloadId;
      seg.historicalConfidence = historicalConfidence(c, seg);
      return true;
    } catch (e) {
      if (e instanceof StorageLimitError) throw e;
      if (e instanceof DuplicateError) rs.duplicatesRejected++;
      await log(project, 'warn', `${seg.timestamp}: skipped “${c.title.slice(0, 60)}” — ${(e as Error).message}`);
    }
  }
  return false;
}

function historicalConfidence(c: Candidate, seg: SegmentState): 'high' | 'medium' | 'low' {
  const b = c.scoreBreakdown ?? {};
  if ((b.entity ?? 0) >= 0.99 && (b.historical ?? 0) >= 0.8) return 'high';
  if ((b.entity ?? 0) >= 0.5 || seg.concept?.type === 'location') return 'medium';
  return 'low';
}

function stripCandidate(c: Candidate): Candidate {
  return { ...c, description: c.description.slice(0, 300), tags: c.tags.slice(0, 10) };
}

function select(seg: SegmentState, c: Candidate, rs: ResearchState) {
  seg.selected = stripCandidate(c);
  seg.selectedId = c.id;
  seg.category = seg.concept ? pickCategories(seg.concept, c)[0] : undefined;
  recordPick(rs, seg.concept, c);
}

async function writeReports(project: Project, segs: SegmentState[]) {
  const folder = `${ROOT_FOLDER}/${project.folderName}/Reports`;
  for (const r of allReports(project, segs)) {
    await saveBlob(new Blob([r.content], { type: `${r.mime};charset=utf-8` }), `${folder}/${r.name}`);
  }
  project.reportsWrittenAt = new Date().toISOString();
}

async function runProject(projectId: string) {
  if (runs.has(projectId)) return;
  const run: Run = { abort: new AbortController(), pause: false, cancel: false };
  runs.set(projectId, run);
  let project = (await db.getProject(projectId))!;
  try {
    const segs = await db.getSegments(projectId);
    project.status = 'running';
    await db.putProject(project);
    await broadcast(project, undefined, 'started');
    await prepare(project, segs, run.abort.signal);
    const { rs, fp } = researchStateFrom(segs, project);

    for (const seg of segs) {
      if (run.pause || run.cancel) break;
      if (!['pending', 'researching', 'downloading', 'selected'].includes(seg.status)) continue;
      try {
        await processSegment(project, segs, seg, rs, fp, run);
      } catch (e) {
        if (e instanceof StorageLimitError) {
          await log(project, 'error', 'Storage limit reached — stopping downloads.');
          seg.status = 'pending';
          run.pause = true;
        } else if ((e as Error)?.name === 'AbortError') {
          seg.status = 'pending';
        } else {
          seg.status = 'error';
          seg.error = String((e as Error)?.message ?? e);
          await log(project, 'error', `${seg.timestamp}: ${seg.error}`);
        }
      }
      seg.finishedAt = Date.now();
      // Persist after every timestamp.
      project.stats = computeStats(segs, { ...project.stats, duplicatesRejected: rs.duplicatesRejected });
      await db.putSegment(seg);
      await db.putProject(project);
      await broadcast(project, seg.index);
    }

    // Automatic gap recovery for timestamps that ended with a text card or nothing.
    if (!run.cancel && !run.pause) {
      const gaps = segs.filter(needsRecovery);
      if (gaps.length) await log(project, 'info', `Gap recovery: retrying ${gaps.length} timestamp(s) with broader and contextual searches`);
      for (const seg of gaps) {
        if (run.pause || run.cancel) break;
        try {
          await recoverOne(project, segs, seg, rs, fp, run.abort.signal);
        } catch (e) {
          if (e instanceof StorageLimitError) {
            run.pause = true;
            break;
          }
          await log(project, 'warn', `${seg.timestamp}: gap recovery failed — ${String((e as Error)?.message ?? e)}`);
        }
        project.stats = computeStats(segs, { ...project.stats, duplicatesRejected: rs.duplicatesRejected });
        await db.putSegment(seg);
        await db.putProject(project);
        await broadcast(project, seg.index);
      }
    }

    if (run.cancel) project.status = 'cancelled';
    else if (run.pause) project.status = 'paused';
    else {
      project.status = 'completed';
      project.stats.currentSubject = 'Writing reports';
      await broadcast(project);
      await writeReports(project, segs);
      project.stats.currentSubject = undefined;
      project.stats.currentTimestamp = undefined;
    }
    project.stats = computeStats(segs, project.stats);
    await db.putProject(project);
    await broadcast(project, undefined, project.status);
  } catch (e) {
    project.status = 'error';
    await log(project, 'error', String((e as Error)?.message ?? e));
    await db.putProject(project);
    await broadcast(project, undefined, 'error');
  } finally {
    runs.delete(projectId);
  }
}

async function recoverOne(project: Project, segs: SegmentState[], seg: SegmentState, rs: ResearchState, fp: Fingerprints, signal: AbortSignal): Promise<boolean> {
  if (!seg.plan) return false;
  const prevStatus = seg.status;
  project.stats.currentTimestamp = seg.timestamp;
  project.stats.currentSubject = 'Gap recovery';
  await broadcast(project, seg.index);
  const r = await recoverSegment({ plan: seg.plan, segmentDuration: seg.duration, plans: segs.map((x) => x.plan!).filter(Boolean) }, depsFor(project, signal, seg), rs);
  if (!r || !r.ranked.length) {
    seg.status = prevStatus;
    return false;
  }
  const prevConcept = seg.concept;
  seg.concept = r.concept ?? seg.concept;
  const base = filenameFor(seg, project.settings.filenameMode, segs);
  const ok = await tryDownload(project, seg, r.ranked, base, fp, rs, signal);
  if (!ok) {
    seg.concept = prevConcept;
    seg.status = prevStatus;
    return false;
  }
  seg.recovered = true;
  seg.candidates = r.ranked.map(stripCandidate);
  seg.passesRun = [...seg.passesRun, ...r.passesRun];
  await log(project, 'info', `${seg.timestamp}: gap recovered with “${seg.selected?.title.slice(0, 60)}”${seg.selected?.origin ? ` (${seg.selected.origin})` : ''}`);
  return true;
}

/** Re-research one timestamp (optionally with the user's own description) and replace its visual in place. */
async function researchOne(projectId: string, index: number, query?: string, excludeIds: string[] = []) {
  const project = (await db.getProject(projectId))!;
  const segs = await db.getSegments(projectId);
  const seg = segs[index];
  if (!seg.plan) throw new Error('This timestamp has not been planned yet');
  seg.rejectedIds = uniq([...(seg.rejectedIds ?? []), ...excludeIds]);
  const exclude = new Set([...seg.rejectedIds, ...(seg.selectedId ? [seg.selectedId] : [])]);
  const { rs, fp } = researchStateFrom(
    segs.filter((x) => x.index !== index),
    project,
  );
  const ctrl = new AbortController();
  let concepts = seg.plan.concepts.filter((c) => !c.graphic);
  const q = query?.trim();
  if (q) {
    const person = project.context!.entities.find((e) => e.kind === 'person' && normalizeKey(e.name) === normalizeKey(q));
    const custom: VisualConcept = {
      type: person ? 'portrait' : seg.concept && !seg.concept.graphic && seg.concept.type !== 'portrait' ? seg.concept.type : 'contextual',
      subject: q,
      subjectKey: normalizeKey(q),
      rationale: `Your description: “${q}”.`,
      entities: person ? [person.key] : [],
      requiredTerms: [],
      terms: contentTerms(q),
      period: seg.plan.story?.period,
      queries: { exact: [q], expanded: seg.plan.story?.place ? [`${q} ${seg.plan.story.place}`] : [], archival: [q], contextual: [q] },
      score: 2,
      source: 'rules',
    };
    concepts = [custom, ...concepts];
  }
  project.stats.currentTimestamp = seg.timestamp;
  const deps = depsFor(project, ctrl.signal, seg, { excludeIds: exclude, settings: { ...project.settings, searchDepth: project.settings.searchDepth === 'fast' ? 'balanced' : 'deep', generateGraphics: false } });
  const r = await researchSegment({ ...seg.plan, concepts: q ? concepts.slice(0, 1).concat(concepts.slice(1, 3)) : concepts }, seg.duration, deps, { ...rs, recentGraphics: [] });
  let ranked = r.ranked;
  let concept = r.concept;
  if (!ranked.length && !q) {
    const rec = await recoverSegment({ plan: seg.plan, segmentDuration: seg.duration, plans: segs.map((x) => x.plan!).filter(Boolean) }, deps, rs);
    if (rec) {
      ranked = rec.ranked;
      concept = rec.concept;
    }
  }
  if (!ranked.length) throw new Error(q ? `No eligible visual found for “${q}”. Your current visual was kept.` : 'No other eligible visual found. Your current visual was kept.');
  const prevConcept = seg.concept;
  seg.concept = concept ?? seg.concept;
  const base = filenameFor(seg, project.settings.filenameMode, segs);
  const ok = await tryDownload(project, seg, ranked, base, fp, rs, ctrl.signal);
  if (!ok) {
    seg.concept = prevConcept;
    await db.putSegment(seg);
    throw new Error('Candidates were found but none passed download verification. Your current visual was kept.');
  }
  seg.userLocked = true;
  seg.candidates = ranked.slice(0, 24).map(stripCandidate);
  project.stats = computeStats(segs, project.stats);
  await db.putSegment(seg);
  await db.putProject(project);
  await broadcast(project, index);
}

// ------------------------------------------------------------------ commands

async function replaceVisual(projectId: string, index: number, candidateId: string) {
  const project = (await db.getProject(projectId))!;
  const segs = await db.getSegments(projectId);
  const seg = segs[index];
  const c = seg.candidates.find((x) => x.id === candidateId);
  if (!c) throw new Error('Candidate not found');
  const { rs, fp } = researchStateFrom(
    segs.filter((x) => x.index !== index),
    project,
  );
  const old = seg.download;
  const ctrl = new AbortController();
  const rec = await downloadCandidate(project, seg, c, filenameFor(seg, project.settings.filenameMode, segs), '', fp, ctrl.signal);
  if (old?.downloadId && old.savedName !== rec.savedName) await sw({ type: 'sw:removeFile', id: old.downloadId });
  select(seg, c, rs);
  seg.download = rec;
  seg.status = 'done';
  seg.userLocked = true;
  seg.reuseNote = undefined;
  seg.missingReason = undefined;
  project.stats = computeStats(segs, project.stats);
  await db.putSegment(seg);
  await db.putProject(project);
  await broadcast(project, index);
}

async function findAlternatives(projectId: string, index: number) {
  const project = (await db.getProject(projectId))!;
  const segs = await db.getSegments(projectId);
  const seg = segs[index];
  const { rs } = researchStateFrom(
    segs.filter((x) => x.index !== index),
    project,
  );
  const settings: Settings = { ...project.settings, searchDepth: 'maximum' };
  project.stats.currentTimestamp = seg.timestamp;
  const entities = new Map(project.context!.entities.map((e) => [e.key, e]));
  // Search every concept fully (no early stop) and keep all eligible candidates.
  const all: Candidate[] = [];
  const review: Candidate[] = [];
  for (const concept of seg.plan!.concepts.filter((c) => !c.graphic).slice(0, 5)) {
    const r = await researchSegment({ ...seg.plan!, concepts: [concept] }, seg.duration, depsFor(project, undefined, seg, { settings, entities, excludeIds: new Set(seg.rejectedIds ?? []) }), { ...rs, recentGraphics: [] });
    for (const c of r.ranked) if (!all.some((x) => x.id === c.id)) all.push(c);
    for (const c of r.review) if (!review.some((x) => x.id === c.id)) review.push(c);
  }
  all.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  seg.candidates = all.slice(0, 24).map(stripCandidate);
  seg.reviewLinks = review.slice(0, 12).map(stripCandidate);
  await db.putSegment(seg);
  await broadcast(project, index, 'alternatives');
}

async function downloadSelected(projectId: string, indexes?: number[]) {
  const project = (await db.getProject(projectId))!;
  const segs = await db.getSegments(projectId);
  const { fp } = researchStateFrom(
    segs.filter((s) => s.status !== 'awaiting_download'),
    project,
  );
  const ctrl = new AbortController();
  for (const seg of segs) {
    if (seg.status !== 'awaiting_download' || (indexes && !indexes.includes(seg.index)) || !seg.selected) continue;
    const base = filenameFor(seg, project.settings.filenameMode, segs);
    try {
      if (seg.selected.provider === 'generated') {
        const blob = await db.getBlob(`${projectId}/${seg.index}`);
        if (!blob) throw new Error('Generated graphic missing');
        const folder = `${ROOT_FOLDER}/${project.folderName}`;
        const saved = await saveBlob(blob, `${folder}/${base}.png`);
        seg.download = { downloadId: saved.id, filename: `${folder}/${base}.png`, savedName: `${base}.png`, mime: 'image/png', ext: 'png', bytes: blob.size, sourceUrl: `generated:${seg.index}`, downloadedAt: new Date().toISOString(), candidateId: seg.selected.id };
      } else {
        seg.download = await downloadCandidate(project, seg, seg.selected, base, '', fp, ctrl.signal);
      }
      seg.status = 'done';
      project.firstDownloadId ??= seg.download.downloadId;
    } catch (e) {
      seg.status = 'error';
      seg.error = String((e as Error).message);
    }
    project.stats = computeStats(segs, project.stats);
    await db.putSegment(seg);
    await db.putProject(project);
    await broadcast(project, seg.index);
  }
  await writeReports(project, segs);
  await db.putProject(project);
}

async function exportZip(projectId: string) {
  const project = (await db.getProject(projectId))!;
  const segs = await db.getSegments(projectId);
  const root = project.folderName;
  async function* files() {
    for (const seg of segs) {
      for (const [d, sub] of [[seg.download, ''], ...seg.alternatives.map((a) => [a, 'Alternatives/'] as const)] as [DownloadRecord | undefined, string][]) {
        if (!d) continue;
        try {
          if (d.sourceUrl.startsWith('generated:')) {
            const blob = await db.getBlob(`${projectId}/${seg.index}`);
            if (blob) yield { name: `${root}/${sub}${d.savedName}`, input: blob };
            continue;
          }
          const res = await httpFetch(d.sourceUrl, { timeoutMs: 300_000 });
          if (!res.ok) continue;
          if (d.converted) {
            const conv = await ensureEditorFriendlyImage(await res.blob());
            yield { name: `${root}/${sub}${d.savedName}`, input: conv.blob };
          } else yield { name: `${root}/${sub}${d.savedName}`, input: res };
        } catch {
          /* skip file that can no longer be fetched */
        }
      }
    }
    for (const r of allReports(project, segs)) yield { name: `${root}/Reports/${r.name}`, input: r.content };
  }
  // client-zip streams entries; Chrome keeps large blobs on disk rather than in RAM.
  const blob = await downloadZip(files()).blob();
  await saveBlob(blob, `${ROOT_FOLDER}/${root}.zip`);
}

async function handle(msg: any): Promise<unknown> {
  if (msg.secrets) secrets = msg.secrets;
  switch (msg.type) {
    case 'engine:ping':
      return { ok: true, running: [...runs.keys()] };
    case 'engine:start':
    case 'engine:resume':
      void runProject(msg.projectId);
      return { ok: true };
    case 'engine:pause': {
      const r = runs.get(msg.projectId);
      if (r) r.pause = true;
      else {
        const p = await db.getProject(msg.projectId);
        if (p && p.status === 'running') {
          p.status = 'paused';
          await db.putProject(p);
        }
      }
      return { ok: true };
    }
    case 'engine:cancel': {
      const r = runs.get(msg.projectId);
      if (r) {
        r.cancel = true;
        r.abort.abort();
      } else {
        const p = await db.getProject(msg.projectId);
        if (p) {
          p.status = 'cancelled';
          await db.putProject(p);
          await broadcast(p, undefined, 'cancelled');
        }
      }
      return { ok: true };
    }
    case 'engine:retryMissing': {
      const project = (await db.getProject(msg.projectId))!;
      const segs = await db.getSegments(msg.projectId);
      const order: Settings['searchDepth'][] = ['fast', 'balanced', 'deep', 'maximum'];
      project.settings.searchDepth = order[Math.min(3, order.indexOf(project.settings.searchDepth) + 1)];
      for (const s of segs) if (needsRecovery(s)) Object.assign(s, { status: 'pending', error: undefined, missingReason: undefined });
      await db.putSegments(segs);
      await db.putProject(project);
      void runProject(msg.projectId);
      return { ok: true };
    }
    case 'engine:replace':
      await replaceVisual(msg.projectId, msg.segmentIndex, msg.candidateId);
      return { ok: true };
    case 'engine:researchOne':
      await researchOne(msg.projectId, msg.segmentIndex, msg.query, msg.excludeIds);
      return { ok: true };
    case 'engine:findAlternatives':
      await findAlternatives(msg.projectId, msg.segmentIndex);
      return { ok: true };
    case 'engine:downloadSelected':
      await downloadSelected(msg.projectId, msg.segmentIndexes);
      return { ok: true };
    case 'engine:exportReports': {
      const project = (await db.getProject(msg.projectId))!;
      await writeReports(project, await db.getSegments(msg.projectId));
      await db.putProject(project);
      return { ok: true };
    }
    case 'engine:exportZip':
      await exportZip(msg.projectId);
      return { ok: true };
  }
  return undefined;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('engine:') || msg.target !== 'offscreen') return false;
  handle(msg)
    .then((r) => sendResponse(r ?? { ok: true }))
    .catch((e) => sendResponse({ ok: false, error: String((e as Error)?.message ?? e) }));
  return true;
});
