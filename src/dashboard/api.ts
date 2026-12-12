import type { Project, SegmentState } from '../shared/types';
import { db } from '../shared/db/idb';

export async function engine(cmd: Record<string, unknown>): Promise<{ ok?: boolean; error?: string; [k: string]: unknown }> {
  const r = (await chrome.runtime.sendMessage({ type: 'sw:engine', cmd })) as { ok?: boolean; error?: string };
  if (r && r.ok === false) throw new Error(r.error ?? 'Engine error');
  return r ?? {};
}

export async function showInFolder(downloadId?: number) {
  await chrome.runtime.sendMessage({ type: 'sw:show', id: downloadId });
}

export async function loadProject(id: string): Promise<{ project: Project; segments: SegmentState[] } | null> {
  const project = await db.getProject(id);
  if (!project) return null;
  return { project, segments: await db.getSegments(id) };
}

export function fmtBytes(n: number): string {
  if (!n) return '0 MB';
  if (n < 1e6) return `${(n / 1e3).toFixed(0)} KB`;
  if (n < 1e9) return `${(n / 1e6).toFixed(1)} MB`;
  return `${(n / 1e9).toFixed(2)} GB`;
}

export function fmtDuration(sec: number): string {
  if (!isFinite(sec) || sec < 0) return '—';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h}h ${m}m` : m ? `${m}m ${r}s` : `${r}s`;
}
