// User preferences learned locally: favourite/rejected visual types and sources, thumbs up/down
// feedback, and visuals the user rejected. Stored in chrome.storage.local; never sent anywhere.
import type { Candidate, PrefChoice, UserPrefs, VisualCategory } from './types';
import { normalizeMediaUrl } from './dedupe/hash';

export const PREFS_KEY = 'svh_prefs';
const MAX_ASSETS = 2000;

export function emptyPrefs(): UserPrefs {
  return { types: {}, sources: {}, feedback: { types: {}, sources: {} }, rejectedAssets: [], favoriteAssets: [] };
}

export function mergePrefs(p: Partial<UserPrefs> | undefined): UserPrefs {
  const e = emptyPrefs();
  if (!p) return e;
  return {
    types: { ...(p.types ?? {}) },
    sources: { ...(p.sources ?? {}) },
    feedback: { types: { ...(p.feedback?.types ?? {}) }, sources: { ...(p.feedback?.sources ?? {}) } },
    rejectedAssets: [...(p.rejectedAssets ?? [])].slice(-MAX_ASSETS),
    favoriteAssets: [...(p.favoriteAssets ?? [])].slice(-MAX_ASSETS),
  };
}

export async function loadPrefs(): Promise<UserPrefs> {
  const r = await chrome.storage.local.get(PREFS_KEY);
  return mergePrefs(r[PREFS_KEY] as Partial<UserPrefs> | undefined);
}

export async function savePrefs(p: UserPrefs): Promise<void> {
  await chrome.storage.local.set({ [PREFS_KEY]: p });
}

/** Keys identifying an asset across projects (provider id and normalised media URL). */
export function assetKeys(c: Pick<Candidate, 'id' | 'mediaUrl' | 'sourcePageUrl'>): string[] {
  const keys = [c.id];
  if (c.mediaUrl) keys.push(normalizeMediaUrl(c.mediaUrl));
  if (c.sourcePageUrl) keys.push(c.sourcePageUrl);
  return keys;
}

export function isRejectedAsset(prefs: UserPrefs | undefined, c: Pick<Candidate, 'id' | 'mediaUrl' | 'sourcePageUrl'>): boolean {
  if (!prefs?.rejectedAssets.length) return false;
  const set = new Set(prefs.rejectedAssets);
  return assetKeys(c).some((k) => set.has(k));
}

/** Records thumbs up/down for a pick: updates learned counts for its categories and source. */
export function recordFeedback(prefs: UserPrefs, c: Pick<Candidate, 'id' | 'mediaUrl' | 'sourcePageUrl' | 'provider'>, categories: VisualCategory[], vote: 'up' | 'down', previous?: 'up' | 'down'): UserPrefs {
  const next = mergePrefs(prefs);
  const bump = (rec: { up: number; down: number } | undefined, v: 'up' | 'down', d: number) => {
    const r = { up: rec?.up ?? 0, down: rec?.down ?? 0 };
    r[v] = Math.max(0, r[v] + d);
    return r;
  };
  for (const cat of categories) {
    if (previous) next.feedback.types[cat] = bump(next.feedback.types[cat], previous, -1);
    next.feedback.types[cat] = bump(next.feedback.types[cat], vote, 1);
  }
  if (c.provider !== 'generated') {
    if (previous) next.feedback.sources[c.provider] = bump(next.feedback.sources[c.provider], previous, -1);
    next.feedback.sources[c.provider] = bump(next.feedback.sources[c.provider], vote, 1);
  }
  const keys = assetKeys(c);
  if (vote === 'up') {
    next.favoriteAssets = [...next.favoriteAssets.filter((k) => !keys.includes(k)), ...keys].slice(-MAX_ASSETS);
    next.rejectedAssets = next.rejectedAssets.filter((k) => !keys.includes(k));
  } else {
    next.favoriteAssets = next.favoriteAssets.filter((k) => !keys.includes(k));
  }
  return next;
}

/** Adds a visual to the "never pick again" list. */
export function rejectAsset(prefs: UserPrefs, c: Pick<Candidate, 'id' | 'mediaUrl' | 'sourcePageUrl'>): UserPrefs {
  const next = mergePrefs(prefs);
  const keys = assetKeys(c);
  next.rejectedAssets = [...next.rejectedAssets.filter((k) => !keys.includes(k)), ...keys].slice(-MAX_ASSETS);
  next.favoriteAssets = next.favoriteAssets.filter((k) => !keys.includes(k));
  return next;
}

function learned(rec: { up: number; down: number } | undefined): number {
  if (!rec) return 1;
  // Smoothed: each net vote moves the weight 4%, bounded to ±20%.
  const net = Math.max(-5, Math.min(5, rec.up - rec.down));
  return 1 + net * 0.04;
}

function explicit(choice: PrefChoice | undefined): number {
  return choice === 'favorite' ? 1.12 : choice === 'rejected' ? 0.55 : 1;
}

/** Multiplier applied to a candidate's score from the user's preferences (≈0.45–1.35). */
export function prefMultiplier(prefs: UserPrefs | undefined, categories: VisualCategory[], provider: string): number {
  if (!prefs) return 1;
  let m = 1;
  for (const cat of categories) m *= explicit(prefs.types[cat]) * learned(prefs.feedback.types[cat]);
  if (provider !== 'generated') m *= explicit(prefs.sources[provider]) * learned(prefs.feedback.sources[provider]);
  return Math.max(0.3, Math.min(1.5, m));
}

/** Concept-level adjustment used when ordering visual ideas (rejected types go last). */
export function conceptPrefAdjust(prefs: UserPrefs | undefined, category: VisualCategory): number {
  if (!prefs) return 0;
  const c = prefs.types[category];
  const l = learned(prefs.feedback.types[category]) - 1;
  return (c === 'favorite' ? 0.12 : c === 'rejected' ? -0.6 : 0) + l * 0.8;
}

export function isSourceRejected(prefs: UserPrefs | undefined, provider: string): boolean {
  return prefs?.sources[provider] === 'rejected';
}
