import type { Settings } from './types';
import { DEFAULT_WEIGHTS } from './rank/score';

export const DEFAULT_SETTINGS: Settings = {
  visualPreference: 'automatic',
  searchDepth: 'balanced',
  imageQuality: 'fullhd',
  aspectRatio: 'automatic',
  duplicateProtection: 'standard',
  downloadMode: 'automatic',
  alternatives: 0,
  rightsPolicy: 'commercial',
  filenameMode: 'exact',
  graphicResolution: '1080p',
  generateGraphics: true,
  maxVideoMB: 250,
  storageLimitMB: 0,
  allowWebm: true,
  weights: { ...DEFAULT_WEIGHTS },
  providers: { wikimedia: true, loc: true, openverse: true, archive: true, nasa: true, pexels: true, pixabay: true },
  keys: {},
  ai: { enabled: false, consent: false, provider: 'anthropic' },
};

export interface DepthProfile {
  passes: ('exact' | 'expanded' | 'archival' | 'contextual' | 'generated')[];
  perQuery: number;
  maxQueriesPerPass: number;
  conceptsToTry: number;
  lookups: number;
}

export function depthProfile(depth: Settings['searchDepth']): DepthProfile {
  switch (depth) {
    case 'fast':
      return { passes: ['exact', 'contextual', 'generated'], perQuery: 8, maxQueriesPerPass: 1, conceptsToTry: 2, lookups: 8 };
    case 'deep':
      return { passes: ['exact', 'expanded', 'archival', 'contextual', 'generated'], perQuery: 20, maxQueriesPerPass: 3, conceptsToTry: 4, lookups: 25 };
    case 'maximum':
      return { passes: ['exact', 'expanded', 'archival', 'contextual', 'generated'], perQuery: 30, maxQueriesPerPass: 4, conceptsToTry: 6, lookups: 40 };
    default:
      return { passes: ['exact', 'expanded', 'archival', 'contextual', 'generated'], perQuery: 12, maxQueriesPerPass: 2, conceptsToTry: 3, lookups: 15 };
  }
}

export function targetWidth(q: Settings['imageQuality']): number {
  return q === '4k' || q === 'best' ? 3840 : q === 'fullhd' ? 1920 : 1280;
}

const STORAGE_KEY = 'svh_settings';

/** Merge stored settings over defaults (new fields get defaults). */
export function mergeSettings(stored: Partial<Settings> | undefined): Settings {
  const s = stored ?? {};
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    weights: { ...DEFAULT_SETTINGS.weights, ...(s.weights ?? {}) },
    providers: { ...DEFAULT_SETTINGS.providers, ...(s.providers ?? {}) },
    keys: { ...(s.keys ?? {}) },
    ai: { ...DEFAULT_SETTINGS.ai, ...(s.ai ?? {}) },
  };
}

export async function loadSettings(): Promise<Settings> {
  const r = await chrome.storage.local.get(STORAGE_KEY);
  return mergeSettings(r[STORAGE_KEY] as Partial<Settings> | undefined);
}

export async function saveSettings(s: Settings): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: s });
}

/** Settings snapshot stored with a project: never contains credentials. */
export function withoutSecrets(s: Settings): Settings {
  return { ...s, keys: {}, ai: { ...s.ai, apiKey: undefined } };
}
