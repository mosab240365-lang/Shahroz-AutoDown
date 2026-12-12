import { useEffect, useMemo, useState } from 'react';
import type { Candidate, Project, SegmentState } from '../../shared/types';
import { db } from '../../shared/db/idb';
import { rightsLabel } from '../../shared/providers/rights';
import { researchLinks } from '../../shared/reports/reports';
import { filenameFor } from '../../shared/parser/timestamps';

type Filter = 'all' | 'done' | 'missing' | 'review' | 'pending';

interface Props {
  project: Project;
  segments: SegmentState[];
  selected: Set<number>;
  onToggle: (index: number) => void;
  onFindAlternatives: (index: number) => Promise<void>;
  onReplace: (index: number, candidateId: string) => Promise<void>;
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

function GeneratedThumb({ projectId, index }: { projectId: string; index: number }) {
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
  }, [projectId, index]);
  return url ? <img src={url} alt="" loading="lazy" /> : <div className="thumb-empty">graphic</div>;
}

function Thumb({ seg, c }: { seg: SegmentState; c?: Candidate }) {
  if (!c) return <div className="thumb-empty">{seg.status === 'researching' ? '…' : '—'}</div>;
  if (c.provider === 'generated') return <GeneratedThumb projectId={seg.projectId} index={seg.index} />;
  return c.thumbnailUrl ? <img src={c.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <div className="thumb-empty">{c.kind}</div>;
}

function Row({ seg, project, all, checked, onToggle, onFindAlternatives, onReplace }: { seg: SegmentState; project: Project; all: SegmentState[]; checked: boolean } & Omit<Props, 'project' | 'segments' | 'selected'>) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const c = seg.selected;
  const name = seg.download?.savedName ?? `${filenameFor(seg, project.settings.filenameMode, all)}.…`;
  const links = researchLinks(seg.concept?.queries.exact[0] ?? seg.concept?.subject ?? seg.text.slice(0, 80));
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(undefined);
    try {
      await fn();
    } catch (e) {
      setErr(String((e as Error).message ?? e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`seg st-${seg.status}`}>
      <div className="seg-main">
        {seg.status === 'awaiting_download' && <input type="checkbox" checked={checked} onChange={() => onToggle(seg.index)} aria-label="Select for download" />}
        <div className="ts">
          <b>{seg.timestamp}</b>
          <small>{seg.duration != null ? `${seg.duration}s${seg.durationEstimated ? ' est.' : ''}` : ''}</small>
        </div>
        <div className="thumb">
          <Thumb seg={seg} c={c} />
        </div>
        <div className="seg-body">
          <p className="narration">{seg.text}</p>
          <div className="meta">
            {seg.concept && (
              <span className="tag">
                {seg.concept.type.replace('_', ' ')}: {seg.concept.subject}
              </span>
            )}
            {c && (
              <a href={c.sourcePageUrl.split(' | ')[0]} target="_blank" rel="noreferrer" className="src" title={c.title}>
                {c.provider} · {c.title.slice(0, 70)}
              </a>
            )}
            {c && <span className="tag">{rightsLabel(c.rights)}</span>}
            {c?.score != null && c.provider !== 'generated' && <span className="tag">score {(c.score * 100).toFixed(0)}</span>}
            {seg.historicalConfidence && <span className="tag">historical match: {seg.historicalConfidence}</span>}
            {seg.download?.converted && <span className="tag">converted {seg.download.converted}</span>}
          </div>
          {seg.missingReason && <p className="warn-text">{seg.missingReason}</p>}
          {seg.error && <p className="err-text">{seg.error}</p>}
          {err && <p className="err-text">{err}</p>}
        </div>
        <div className="seg-side">
          <span className={`status s-${seg.status}`}>{STATUS_LABEL[seg.status]}</span>
          <code className="fname">{name}</code>
          <div className="row-actions">
            <button
              className="ghost"
              disabled={busy || !seg.plan}
              onClick={() =>
                run(async () => {
                  await onFindAlternatives(seg.index);
                  setOpen(true);
                })
              }
            >
              {busy ? 'Searching…' : 'Find alternatives'}
            </button>
            {seg.candidates.length > 0 && (
              <button className="ghost" onClick={() => setOpen(!open)}>
                {open ? 'Hide' : `Replace (${seg.candidates.length})`}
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
              </small>
              <button disabled={busy || a.id === seg.selectedId} onClick={() => run(() => onReplace(seg.index, a.id))}>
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
        if (filter === 'review') return s.status === 'awaiting_download';
        if (filter === 'pending') return ['pending', 'researching', 'downloading'].includes(s.status);
        return true;
      }),
    [props.segments, filter],
  );
  return (
    <section className="timeline">
      <div className="tl-head">
        <h3>Timeline</h3>
        <div className="filters">
          {(['all', 'done', 'missing', 'review', 'pending'] as Filter[]).map((f) => (
            <button key={f} className={filter === f ? 'chip on' : 'chip'} onClick={() => setFilter(f)}>
              {f}
            </button>
          ))}
        </div>
      </div>
      {list.slice(0, limit).map((s) => (
        <Row key={s.index} seg={s} project={props.project} all={props.segments} checked={props.selected.has(s.index)} onToggle={props.onToggle} onFindAlternatives={props.onFindAlternatives} onReplace={props.onReplace} />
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
