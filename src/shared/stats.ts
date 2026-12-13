import type { ProjectStats, SegmentState } from './types';

export function emptyStats(total: number): ProjectStats {
  return { total, researched: 0, found: 0, downloaded: 0, missing: 0, duplicatesRejected: 0, images: 0, videos: 0, maps: 0, charts: 0, bytes: 0, titleCards: 0, recovered: 0 };
}

/** Recomputes the live counters from the persisted segment states (real progress only). */
export function computeStats(segs: SegmentState[], prev?: ProjectStats): ProjectStats {
  const s = emptyStats(segs.length);
  let timeSum = 0;
  let timeN = 0;
  for (const g of segs) {
    if (['done', 'missing', 'awaiting_download', 'error'].includes(g.status)) s.researched++;
    if (g.selected) s.found++;
    if (g.download) {
      s.downloaded++;
      s.bytes += g.download.bytes;
      if (g.selected?.provider === 'generated') {
        if (g.concept?.graphic && (g.concept.graphic.kind === 'locator_map' || g.concept.graphic.kind === 'comparison_map')) s.maps++;
        else if (g.concept?.graphic?.kind === 'title_card') s.titleCards = (s.titleCards ?? 0) + 1;
        else s.charts++;
      } else if (g.download.mime.startsWith('video/')) s.videos++;
      else s.images++;
    }
    for (const a of g.alternatives) s.bytes += a.bytes;
    if (g.status === 'missing' || g.status === 'error') s.missing++;
    if (g.recovered) s.recovered = (s.recovered ?? 0) + 1;
    if (g.startedAt && g.finishedAt && g.finishedAt >= g.startedAt) {
      timeSum += (g.finishedAt - g.startedAt) / 1000;
      timeN++;
    }
  }
  s.duplicatesRejected = prev?.duplicatesRejected ?? 0;
  s.avgSecondsPerSegment = timeN ? timeSum / timeN : undefined;
  s.currentTimestamp = prev?.currentTimestamp;
  s.currentSubject = prev?.currentSubject;
  return s;
}
