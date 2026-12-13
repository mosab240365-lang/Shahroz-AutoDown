import { useEffect, useMemo, useState } from 'react';
import type { Candidate, Project, SegmentState, UserPrefs } from '../../shared/types';
import { db } from '../../shared/db/idb';
import { rightsLabel } from '../../shared/providers/rights';
import { researchLinks } from '../../shared/reports/reports';
import { filenameFor } from '../../shared/parser/timestamps';
import { periodLabel, pickCategories, roleOf } from '../../shared/nlp/story';
import { recordFeedback, rejectAsset } from '../../shared/prefs';

type Filter = 'all' | 'done' | 'missing' | 'cards' | 'review' | 'pending';

interface Props {
  project: Project;
  segments: SegmentState[];
  selected: Set<number>;
  prefs: UserPrefs;
  onPrefs: (p: UserPrefs) => Promise<void>;
  onToggle: (index: number) => void;
  onFindAlternatives: (index: number) => Promise<void>;
  onReplace: (index: number, candidateId: string) => Promise<void>;
  onResearchOne: (index: number, query?: string, excludeIds?: string[]) => Promise<void>;
  onSegmentChanged: (seg: SegmentState) => void;
}

const STATUS_LABEL: Record<SegmentState['status'], string> = {
  pending: 'Queued',
  researching: 'Researching',
  selected: 'Selected',
  downloading: 'Downloading',
  done: 'Downloaded',
  missing: 'Missing',
  error: 'Error',
  awaiting_download: 'Awaiting download',
};

const ROLE_LABEL: Record<string, string> = {
  establishing: 'establishing shot',
  person: 'person',
  record: 'record',
  geography: 'geography',
  event: 'event',
  data: 'data graphic',
  context: 'context',
  card: 'text card',
};

function GeneratedThumb({ projectId, index, stamp }: { projectId: string; index: number; stamp?: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let u: string | undefined;
    db.getBlob(`${projectId}/${index}`).then((b) => {
      if (b) {
        u = URL.createObjectURL(b);
        setUrl(u);
      }
    });
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [projectId, index, stamp]);
  return url ? <img src={url} alt="" loading="lazy" /> : <div className="thumb-empty">graphic</div>;
}

function Thumb({ seg, c }: { seg: SegmentState; c?: Candidate }) {
  if (!c) return <div className="thumb-empty">{seg.status === 'researching' ? '…' : '—'}</div>;
  if (c.provider === 'generated') return <GeneratedThumb projectId={seg.projectId} index={seg.index} stamp={seg.download?.downloadedAt} />;
  return c.thumbnailUrl ? <img src={c.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <div className="thumb-empty">{c.kind}</div>;
}

function Row({ seg, project, all, checked, prefs, onPrefs, onToggle, onFindAlternatives, onReplace, onResearchOne, onSegmentChanged }: { seg: SegmentState; project: Project; all: SegmentState[]; checked: boolean } & Omit<Props, 'project' | 'segments' | 'selected'>) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [err, setErr] = useState<string>();
  const [askQuery, setAskQuery] = useState(false);
  const [query, setQuery] = useState('');
  const c = seg.selected;
  const name = seg.download?.savedName ?? `${filenameFor(seg, project.settings.filenameMode, all)}.…`;
  const links = researchLinks(seg.concept?.queries.exact[0] ?? seg.concept?.subject ?? seg.text.slice(0, 80));
  const story = seg.plan?.story;
  const running = project.status === 'running';
  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setErr(undefined);
    try {
      await fn();
    } catch (e) {
      setErr(String((e as Error).message ?? e));
    } finally {
      setBusy(undefined);
    }
  };

  const vote = async (v: 'up' | 'down') => {
    if (!c || !seg.concept) return;
    if (seg.feedback === v) return;
    const cats = pickCategories(seg.concept.graphic?.kind === 'title_card' ? { type: 'title_card' } : seg.concept, c);
    const next = recordFeedback(prefs, c, cats, v, seg.feedback);
    await onPrefs(next);
    const updated: SegmentState = { ...seg, feedback: v, userLocked: v === 'up' ? true : seg.userLocked };
    await db.putSegment(updated);
    onSegmentChanged(updated);
  };

  const rejectAndReplace = () =>
    run('reject', async () => {
      if (!c) return;
      if (c.provider !== 'generated') await onPrefs(rejectAsset(prefs, c)); // saved before the engine reads it
      await onResearchOne(seg.index, undefined, [c.id]);
    });

  return (
    <div className={`seg st-${seg.status}`}>
      <div className="seg-main">
        {seg.status === 'awaiting_download' && <input type="checkbox" checked={checked} onChange={() => onToggle(seg.index)} aria-label="Select for download" />}
        <div className="ts">
          <b>{seg.timestamp}</b>
          <small>{seg.duration != null ? `${seg.duration}s${seg.durationEstimated ? ' est.' : ''}` : ''}</small>
          {story && story.sceneLength > 1 && <small className="scene">scene {story.sceneId + 1}</small>}
        </div>
        <div className="thumb">
          <Thumb seg={seg} c={c} />
        </div>
        <div className="seg-body">
          <p className="narration">{seg.text}</p>
          <div className="meta">
            {seg.concept && (
              <span className="tag" title={seg.concept.rationale}>
                {ROLE_LABEL[roleOf(seg.concept)] ?? seg.concept.type}: {seg.concept.subject}
              </span>
            )}
            {story && periodLabel(story.period) && <span className="tag">period {periodLabel(story.period)}{story.period.source === 'inherited' ? ' (carried forward)' : ''}</span>}
            {c && (
              <a href={c.sourcePageUrl.split(' | ')[0]} target="_blank" rel="noreferrer" className="src" title={c.title}>
                {c.provider} · {c.title.slice(0, 70)}
              </a>
            )}
            {c && <span className="tag">{rightsLabel(c.rights)}</span>}
            {c?.score != null && c.provider !== 'generated' && <span className="tag">score {(c.score * 100).toFixed(0)}</span>}
            {c?.verification && (
              <span className="tag ok" title={c.verification.detail}>
                ✔ identity: {c.verification.level}
              </span>
            )}
            {c?.periodNote && <span className="tag warn">⚠ {c.periodNote}</span>}
            {c?.origin && <span className="tag">{c.origin}</span>}
            {seg.recovered && <span className="tag ok">recovered automatically</span>}
            {seg.userLocked && <span className="tag">🔒 your choice</span>}
            {seg.download?.converted && <span className="tag">converted {seg.download.converted}</span>}
          </div>
          {seg.missingReason && <p className="warn-text">{seg.missingReason}</p>}
          {seg.error && <p className="err-text">{seg.error}</p>}
          {err && <p className="err-text">{err}</p>}
          {askQuery && (
            <form
              className="ask"
              onSubmit={(e) => {
                e.preventDefault();
                void run('search', async () => {
                  await onResearchOne(seg.index, query.trim() || undefined);
                  setAskQuery(false);
                  setQuery('');
                });
              }}
            >
              <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Optional: describe the visual you want (e.g. “Brooklyn Bridge under construction 1878”)" />
              <button type="submit" disabled={!!busy}>
                {busy === 'search' ? 'Searching…' : 'Search'}
              </button>
              <button type="button" className="ghost" onClick={() => setAskQuery(false)}>
                Cancel
              </button>
            </form>
          )}
        </div>
        <div className="seg-side">
          <span className={`status s-${seg.status}`}>{busy ? 'Working…' : STATUS_LABEL[seg.status]}</span>
          <code className="fname">{name}</code>
          {c && (
            <div className="votes">
              <button className={`ghost small ${seg.feedback === 'up' ? 'on' : ''}`} title="Good pick: keep it and prefer visuals like this" onClick={() => void vote('up')}>
                👍
              </button>
              <button className={`ghost small ${seg.feedback === 'down' ? 'on' : ''}`} title="Bad pick: prefer other kinds of visuals" onClick={() => void vote('down')}>
                👎
              </button>
            </div>
          )}
          <div className="row-actions">
            <button className="ghost" disabled={!!busy || running || !seg.plan} onClick={() => setAskQuery(!askQuery)} title="Search this timestamp again; the file keeps its timestamp name">
              Search again…
            </button>
            {c && (
              <button className="ghost" disabled={!!busy || running} onClick={rejectAndReplace} title="Never use this visual again and find another for this timestamp">
                {busy === 'reject' ? 'Replacing…' : 'Reject & replace'}
              </button>
            )}
            <button
              className="ghost"
              disabled={!!busy || !seg.plan}
              onClick={() =>
                run('alts', async () => {
                  await onFindAlternatives(seg.index);
                  setOpen(true);
                })
              }
            >
              {busy === 'alts' ? 'Searching…' : 'Find alternatives'}
            </button>
            {seg.candidates.length > 0 && (
              <button className="ghost" onClick={() => setOpen(!open)}>
                {open ? 'Hide' : `Choose (${seg.candidates.length})`}
              </button>
            )}
          </div>
        </div>
      </div>
      {open && (
        <div className="alts">
          {seg.candidates.map((a) => (
            <div key={a.id} className={`alt ${a.id === seg.selectedId ? 'current' : ''}`}>
              <div className="alt-thumb">{a.thumbnailUrl ? <img src={a.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <div className="thumb-empty">{a.kind}</div>}</div>
              <a href={a.sourcePageUrl} target="_blank" rel="noreferrer" title={a.title}>
                {a.title.slice(0, 60)}
              </a>
              <small>
                {a.provider} · {a.kind} · {rightsLabel(a.rights)} · {((a.score ?? 0) * 100).toFixed(0)}
                {a.verification ? ' · ✔ identity' : ''}
                {a.periodNote ? ' · ⚠ modern view' : ''}
              </small>
              <button disabled={!!busy || a.id === seg.selectedId} onClick={() => run('replace', () => onReplace(seg.index, a.id))}>
                {a.id === seg.selectedId ? 'Current' : 'Use this'}
              </button>
            </div>
          ))}
          {seg.reviewLinks.length > 0 && (
            <div className="review">
              <b>Relevant but not licence-eligible (manual review only):</b>
              {seg.reviewLinks.slice(0, 6).map((r) => (
                <a key={r.id} href={r.sourcePageUrl} target="_blank" rel="noreferrer">
                  {r.title.slice(0, 50)} ({rightsLabel(r.rights)})
                </a>
              ))}
            </div>
          )}
          <div className="review">
            <b>Manual research:</b>
            <a href={links.googleImages} target="_blank" rel="noreferrer">Google Images</a>
            <a href={links.bingImages} target="_blank" rel="noreferrer">Bing Images</a>
            <a href={links.youtube} target="_blank" rel="noreferrer">YouTube</a>
            <a href={links.commons} target="_blank" rel="noreferrer">Commons</a>
          </div>
        </div>
      )}
    </div>
  );
}

export function Timeline(props: Props) {
  const [filter, setFilter] = useState<Filter>('all');
  const [limit, setLimit] = useState(150);
  const list = useMemo(
    () =>
      props.segments.filter((s) => {
        if (filter === 'done') return s.status === 'done';
        if (filter === 'missing') return s.status === 'missing' || s.status === 'error';
        if (filter === 'cards') return s.concept?.graphic?.kind === 'title_card';
        if (filter === 'review') return s.status === 'awaiting_download';
        if (filter === 'pending') return ['pending', 'researching', 'downloading'].includes(s.status);
        return true;
      }),
    [props.segments, filter],
  );
  const labels: Record<Filter, string> = { all: 'all', done: 'done', missing: 'missing', cards: 'text cards', review: 'review', pending: 'pending' };
  return (
    <section className="timeline">
      <div className="tl-head">
        <h3>Timeline</h3>
        <div className="filters">
          {(Object.keys(labels) as Filter[]).map((f) => (
            <button key={f} className={filter === f ? 'chip on' : 'chip'} onClick={() => setFilter(f)}>
              {labels[f]}
            </button>
          ))}
        </div>
      </div>
      {list.slice(0, limit).map((s) => (
        <Row
          key={s.index}
          seg={s}
          project={props.project}
          all={props.segments}
          checked={props.selected.has(s.index)}
          prefs={props.prefs}
          onPrefs={props.onPrefs}
          onToggle={props.onToggle}
          onFindAlternatives={props.onFindAlternatives}
          onReplace={props.onReplace}
          onResearchOne={props.onResearchOne}
          onSegmentChanged={props.onSegmentChanged}
        />
      ))}
      {list.length > limit && (
        <button className="ghost more" onClick={() => setLimit(limit + 300)}>
          Show more ({list.length - limit} remaining)
        </button>
      )}
      {!list.length && <p className="muted">Nothing here yet.</p>}
    </section>
  );
}
