import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Project, ProgressEvent, SegmentState, Settings, UserPrefs } from '../shared/types';
import { parseScript } from '../shared/parser/timestamps';
import { detectKind, importTranscript } from '../shared/parser/fileImport';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, withoutSecrets } from '../shared/settings';
import { db } from '../shared/db/idb';
import { safeName } from '../shared/media/verify';
import { emptyStats } from '../shared/stats';
import { emptyPrefs, loadPrefs, savePrefs } from '../shared/prefs';
import { engine, fmtBytes, fmtDuration, loadProject, showInFolder } from './api';
import { SettingsPanel } from './components/SettingsPanel';
import { Timeline } from './components/Timeline';

function uniqueFolder(base: string, existing: Project[]): string {
  const used = new Set(existing.map((p) => p.folderName.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!used.has(`${base} (${i})`.toLowerCase())) return `${base} (${i})`;
}

export function App() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [prefs, setPrefs] = useState<UserPrefs>(emptyPrefs());
  const [title, setTitle] = useState('');
  const [script, setScript] = useState('');
  const [importNote, setImportNote] = useState<string>();
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeId, setActiveId] = useState<string>();
  const [project, setProject] = useState<Project>();
  const [segments, setSegments] = useState<SegmentState[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [now, setNow] = useState(Date.now());
  const fileRef = useRef<HTMLInputElement>(null);

  const parsed = useMemo(() => (script.trim() ? parseScript(script) : null), [script]);

  useEffect(() => {
    loadSettings().then(setSettings);
    loadPrefs().then(setPrefs);
    db.listProjects().then((ps) => {
      const sorted = ps.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setProjects(sorted);
      if (sorted[0]) setActiveId(sorted[0].id);
    });
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const refresh = useCallback(async (id: string | undefined) => {
    if (!id) return;
    const r = await loadProject(id);
    if (!r) return;
    setProject(r.project);
    setSegments(r.segments);
    setProjects((ps) => ps.map((p) => (p.id === id ? r.project : p)));
  }, []);

  useEffect(() => {
    setSelected(new Set());
    void refresh(activeId);
  }, [activeId, refresh]);

  // Live progress from the engine (throttled refresh from IndexedDB, the single source of truth).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pendingIdx = new Set<number>();
    let full = false;
    const listener = (msg: ProgressEvent) => {
      if (msg?.type !== 'progress' || msg.projectId !== activeId) return false;
      setProject((p) => (p ? { ...p, status: msg.status, stats: msg.stats } : p));
      if (msg.segmentIndex == null) full = true;
      else pendingIdx.add(msg.segmentIndex);
      if (!timer)
        timer = setTimeout(async () => {
          timer = undefined;
          const idxs = [...pendingIdx];
          pendingIdx.clear();
          const id = activeId!;
          if (full || idxs.length > 20) {
            full = false;
            await refresh(id);
            return;
          }
          const p = await db.getProject(id);
          const segs = await Promise.all(idxs.map((i) => db.getSegment(id, i)));
          if (p) setProject(p);
          setSegments((cur) => {
            const next = cur.slice();
            for (const s of segs) if (s) next[s.index] = s;
            return next;
          });
        }, 500);
      return false;
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => {
      chrome.runtime.onMessage.removeListener(listener);
      if (timer) clearTimeout(timer);
    };
  }, [activeId, refresh]);

  const updatePrefs = async (p: UserPrefs) => {
    setPrefs(p);
    await savePrefs(p);
  };

  const updateSettings = (s: Settings) => {
    setSettings(s);
    void saveSettings(s);
  };

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      setBusy(undefined);
      await refresh(activeId);
    }
  };

  const onFile = async (f: File) => {
    try {
      const text = importTranscript(f.name, new Uint8Array(await f.arrayBuffer()));
      setScript(text);
      setImportNote(`Imported ${f.name} (${(detectKind(f.name) ?? 'txt').toUpperCase()})`);
      if (!title.trim()) setTitle(f.name.replace(/\.[^.]+$/, ''));
    } catch (e) {
      setError(`Could not read ${f.name}: ${(e as Error).message}`);
    }
  };

  const start = async () => {
    setError(undefined);
    if (!title.trim()) return setError('Enter the video title or topic.');
    if (!parsed || !parsed.segments.length) return setError('No valid timestamps were found in the script.');
    if (settings.ai.enabled && !settings.ai.consent) return setError('AI planning is enabled but consent to send the narration is not given (Advanced settings).');
    const existing = await db.listProjects();
    const id = crypto.randomUUID();
    const { segments: segs, ...parseRest } = parsed;
    const p: Project = {
      id,
      title: title.trim(),
      folderName: uniqueFolder(safeName(title.trim()) || 'Untitled Project', existing),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      status: 'draft',
      settings: withoutSecrets(settings),
      parse: parseRest,
      stats: emptyStats(segs.length),
      log: [],
    };
    await db.putProject(p);
    await db.putSegments(segs.map((s) => ({ ...s, projectId: id, status: 'pending', candidates: [], reviewLinks: [], alternatives: [], attempts: 0, passesRun: [] })));
    setProjects([p, ...existing.filter((x) => x.id !== id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))]);
    setActiveId(id);
    await act('start', () => engine({ type: 'engine:start', projectId: id }));
  };

  const newProject = () => {
    setTitle('');
    setScript('');
    setImportNote(undefined);
    setActiveId(undefined);
    setProject(undefined);
    setSegments([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const st = project?.stats;
  const remaining = st ? st.total - st.researched : 0;
  const elapsed = project ? (project.status === 'running' ? now : Date.parse(project.updatedAt)) - Date.parse(project.createdAt) : 0;
  const eta = st?.avgSecondsPerSegment ? remaining * st.avgSecondsPerSegment : NaN;
  const pct = st && st.total ? Math.round((st.researched / st.total) * 100) : 0;
  const running = project?.status === 'running';
  const awaiting = segments.filter((s) => s.status === 'awaiting_download').length;

  return (
    <div className="app">
      <header>
        <div className="brand">
          <img src="icons/icon48.png" alt="" />
          <div>
            <h1>SHAHROZ VISUAL HUNTER</h1>
            <p>One licensed visual per timestamp — named exactly by timestamp.</p>
          </div>
        </div>
        <button className="ghost" onClick={newProject}>
          New project
        </button>
      </header>

      <section className="card input">
        <label className="field big">
          <span>Video title or topic</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. The ENTIRE History of the United Blood Nation" />
        </label>
        <label className="field big">
          <span>
            Timestamped script
            <button className="link" onClick={() => fileRef.current?.click()}>
              Upload TXT / SRT / VTT / DOCX
            </button>
          </span>
          <textarea value={script} onChange={(e) => setScript(e.target.value)} placeholder={'(0:00) First sentence of narration...\n(0:05) Next part...'} spellCheck={false} />
          <input
            ref={fileRef}
            type="file"
            hidden
            accept=".txt,.srt,.vtt,.docx,text/plain"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onFile(f);
              e.target.value = '';
            }}
          />
        </label>
        {importNote && <p className="muted">{importNote}</p>}
        {parsed && (
          <div className="parse-info">
            <span>
              <b>{parsed.segments.length}</b> timestamps
            </span>
            {parsed.lastTimestamp && (
              <span>
                last <b>{parsed.lastTimestamp}</b>
              </span>
            )}
            {parsed.totalDuration != null && (
              <span>
                ≈ <b>{fmtDuration(parsed.totalDuration)}</b>
              </span>
            )}
            {parsed.segments.length > 0 && (
              <span>
                files <code>{parsed.segments[0].filenameBase}</code> … <code>{parsed.segments[parsed.segments.length - 1].filenameBase}</code>
              </span>
            )}
          </div>
        )}
        {parsed && parsed.warnings.length > 0 && (
          <ul className="warnings">
            {parsed.warnings.slice(0, 12).map((w, i) => (
              <li key={i} className={`w-${w.kind}`}>
                {w.message}
              </li>
            ))}
            {parsed.warnings.length > 12 && <li>…and {parsed.warnings.length - 12} more</li>}
          </ul>
        )}
        <SettingsPanel settings={settings} onChange={updateSettings} prefs={prefs} onPrefs={updatePrefs} />
        <button className="primary" disabled={!!busy || running} onClick={() => void start()}>
          {busy === 'start' ? 'Starting…' : 'FIND & DOWNLOAD VISUALS'}
        </button>
        {error && <p className="err-text">{error}</p>}
      </section>

      {project && st && (
        <section className="card progress">
          <div className="p-head">
            <div>
              <h2>{project.title}</h2>
              <p className="muted">
                Downloads/Shahroz Visual Hunter/{project.folderName}/ · <span className={`status s-${project.status}`}>{project.status}</span>
                {project.context && (
                  <>
                    {' '}
                    · niche: {project.context.niche.replace('_', ' ')} · topic: {project.context.mainTopic}
                    {project.context.aiAssisted ? ' · AI-assisted plan' : ''}
                  </>
                )}
              </p>
            </div>
            <div className="controls">
              {running ? (
                <button onClick={() => act('pause', () => engine({ type: 'engine:pause', projectId: project.id }))}>Pause</button>
              ) : (
                ['paused', 'error', 'cancelled', 'draft'].includes(project.status) && (
                  <button onClick={() => act('resume', () => engine({ type: 'engine:resume', projectId: project.id }))}>Resume</button>
                )
              )}
              {running && (
                <button className="danger" onClick={() => act('cancel', () => engine({ type: 'engine:cancel', projectId: project.id }))}>
                  Cancel
                </button>
              )}
              <button disabled={running || !st.missing} onClick={() => act('retry', () => engine({ type: 'engine:retryMissing', projectId: project.id }))}>
                Retry missing
              </button>
              {awaiting > 0 && (
                <button disabled={!!busy} onClick={() => act('dl', () => engine({ type: 'engine:downloadSelected', projectId: project.id, segmentIndexes: selected.size ? [...selected] : undefined }))}>
                  {busy === 'dl' ? 'Downloading…' : `Download ${selected.size ? `selected (${selected.size})` : `all (${awaiting})`}`}
                </button>
              )}
              <button className="ghost" onClick={() => void showInFolder(project.firstDownloadId)}>
                Open project folder
              </button>
              <button className="ghost" disabled={!!busy} onClick={() => act('report', () => engine({ type: 'engine:exportReports', projectId: project.id }))}>
                {busy === 'report' ? 'Exporting…' : 'Export report'}
              </button>
              <button className="ghost" disabled={!!busy || running} onClick={() => act('zip', () => engine({ type: 'engine:exportZip', projectId: project.id }))}>
                {busy === 'zip' ? 'Building ZIP…' : 'Export ZIP'}
              </button>
            </div>
          </div>
          <div className="bar">
            <div style={{ width: `${pct}%` }} />
          </div>
          <div className="kpis">
            <div>
              <b>{st.total}</b>
              <span>timestamps</span>
            </div>
            <div>
              <b>{st.researched}</b>
              <span>researched</span>
            </div>
            <div>
              <b>{st.found}</b>
              <span>visuals found</span>
            </div>
            <div>
              <b>{st.downloaded}</b>
              <span>downloaded</span>
            </div>
            <div>
              <b>{st.missing}</b>
              <span>missing</span>
            </div>
            <div>
              <b>{st.duplicatesRejected}</b>
              <span>duplicates rejected</span>
            </div>
            <div>
              <b>
                {st.images}/{st.videos}/{st.maps}/{st.charts}
              </b>
              <span>images / videos / maps / charts</span>
            </div>
            <div>
              <b>{st.titleCards ?? 0}</b>
              <span>text cards (no licensed match)</span>
            </div>
            <div>
              <b>{st.recovered ?? 0}</b>
              <span>gaps recovered automatically</span>
            </div>
            <div>
              <b>{fmtBytes(st.bytes)}</b>
              <span>storage</span>
            </div>
            <div>
              <b>{fmtDuration(elapsed / 1000)}</b>
              <span>elapsed</span>
            </div>
            <div>
              <b>{running ? fmtDuration(eta) : '—'}</b>
              <span>remaining (est.)</span>
            </div>
          </div>
          {running && (
            <p className="now">
              {st.currentTimestamp ? <b>{st.currentTimestamp}</b> : null} {st.currentSubject ?? 'Preparing…'}
            </p>
          )}
          {project.log.length > 0 && (
            <details className="log">
              <summary>Activity log ({project.log.length})</summary>
              <pre>
                {project.log
                  .slice(-120)
                  .map((l) => `${l.t.slice(11, 19)} ${l.level.toUpperCase()} ${l.msg}`)
                  .join('\n')}
              </pre>
            </details>
          )}
        </section>
      )}

      {project && (
        <Timeline
          project={project}
          segments={segments}
          selected={selected}
          onToggle={(i) =>
            setSelected((s) => {
              const n = new Set(s);
              if (n.has(i)) n.delete(i);
              else n.add(i);
              return n;
            })
          }
          onFindAlternatives={async (i) => {
            await engine({ type: 'engine:findAlternatives', projectId: project.id, segmentIndex: i });
            await refresh(project.id);
          }}
          onReplace={async (i, cid) => {
            await engine({ type: 'engine:replace', projectId: project.id, segmentIndex: i, candidateId: cid });
            await refresh(project.id);
          }}
          prefs={prefs}
          onPrefs={updatePrefs}
          onResearchOne={async (i, query, excludeIds) => {
            try {
              await engine({ type: 'engine:researchOne', projectId: project.id, segmentIndex: i, query, excludeIds });
            } finally {
              await refresh(project.id);
            }
          }}
          onSegmentChanged={(seg) => setSegments((cur) => cur.map((x) => (x.index === seg.index ? seg : x)))}
        />
      )}

      {projects.length > 0 && (
        <section className="card projects">
          <h3>Projects</h3>
          {projects.map((p) => (
            <div key={p.id} className={`proj ${p.id === activeId ? 'on' : ''}`}>
              <button className="link" onClick={() => setActiveId(p.id)}>
                {p.title}
              </button>
              <span className="muted">
                {new Date(p.createdAt).toLocaleString()} · {p.stats.downloaded}/{p.stats.total} · {p.status}
              </span>
              <button
                className="ghost small"
                disabled={p.status === 'running'}
                onClick={async () => {
                  if (!confirm(`Remove “${p.title}” from the dashboard? Downloaded files stay on disk.`)) return;
                  await db.deleteProject(p.id);
                  setProjects((ps) => ps.filter((x) => x.id !== p.id));
                  if (activeId === p.id) newProject();
                }}
              >
                Remove
              </button>
            </div>
          ))}
        </section>
      )}
      <footer className="muted">
        Relevance is scored from titles, descriptions, tags, dates and locations (metadata), not by analysing pixels. Licences are reported as published by each source — verify before commercial use.
      </footer>
    </div>
  );
}
