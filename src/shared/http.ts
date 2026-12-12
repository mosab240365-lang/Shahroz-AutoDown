// Fetch helper with per-host rate limiting, retries with backoff, timeouts and a pluggable cache.

export interface CacheStore {
  get(key: string): Promise<unknown | undefined>;
  set(key: string, value: unknown, ttlMs: number): Promise<void>;
}

export class MemoryCache implements CacheStore {
  private m = new Map<string, { v: unknown; exp: number }>();
  async get(key: string) {
    const e = this.m.get(key);
    if (!e) return undefined;
    if (e.exp < Date.now()) {
      this.m.delete(key);
      return undefined;
    }
    return e.v;
  }
  async set(key: string, value: unknown, ttlMs: number) {
    this.m.set(key, { v: value, exp: Date.now() + ttlMs });
  }
}

export class HttpError extends Error {
  constructor(
    public status: number,
    public url: string,
    message?: string,
  ) {
    super(message ?? `HTTP ${status} for ${url}`);
  }
}

/** Minimum interval between requests to the same host (ms). */
const HOST_INTERVAL: Record<string, number> = {
  'commons.wikimedia.org': 250,
  'en.wikipedia.org': 150,
  'www.wikidata.org': 350,
  'api.openverse.org': 1500,
  'www.loc.gov': 1100,
  'archive.org': 600,
  'images-api.nasa.gov': 300,
  'api.pexels.com': 400,
  'pixabay.com': 400,
};

const hostQueues = new Map<string, Promise<void>>();
const hostBlockedUntil = new Map<string, number>();

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitTurn(host: string): Promise<void> {
  const interval = HOST_INTERVAL[host] ?? 200;
  const prev = hostQueues.get(host) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((r) => (release = r));
  hostQueues.set(
    host,
    prev.then(() => next),
  );
  await prev;
  const blocked = (hostBlockedUntil.get(host) ?? 0) - Date.now();
  if (blocked > 0) await sleep(blocked);
  setTimeout(release, interval);
}

export function isHostBlocked(host: string): boolean {
  return (hostBlockedUntil.get(host) ?? 0) > Date.now() + 60_000;
}

export interface FetchOpts {
  timeoutMs?: number;
  retries?: number;
  headers?: Record<string, string>;
  method?: string;
  body?: BodyInit;
  signal?: AbortSignal;
}

export const CLIENT_AGENT = 'ShahrozVisualHunter/1.0 (Chromium extension; open-source research tool)';

export async function httpFetch(url: string, opts: FetchOpts = {}): Promise<Response> {
  const host = new URL(url).host;
  const retries = opts.retries ?? 3;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    await waitTurn(host);
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 30_000);
    try {
      const headers: Record<string, string> = { ...(opts.headers ?? {}) };
      if (/wikimedia\.org|wikipedia\.org|wikidata\.org/.test(host)) headers['Api-User-Agent'] = CLIENT_AGENT;
      // Outside a browser (tests/CI) send a descriptive User-Agent as Wikimedia's policy requires.
      if (typeof (globalThis as any).chrome?.runtime?.id !== 'string' && typeof (globalThis as any).process?.versions?.node === 'string') headers['User-Agent'] = CLIENT_AGENT;
      const res = await fetch(url, { method: opts.method ?? 'GET', headers, body: opts.body, signal: ctrl.signal, credentials: 'omit' });
      if (res.status === 429 || res.status === 503) {
        const ra = Number(res.headers.get('retry-after'));
        const wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : 2000 * 2 ** attempt;
        hostBlockedUntil.set(host, Date.now() + Math.min(wait, 10 * 60_000));
        lastErr = new HttpError(res.status, url, `Rate limited by ${host}`);
        if (attempt < retries && wait <= 30_000) {
          await sleep(wait);
          continue;
        }
        throw lastErr;
      }
      if (res.status >= 500 && attempt < retries) {
        lastErr = new HttpError(res.status, url);
        await sleep(800 * 2 ** attempt);
        continue;
      }
      return res;
    } catch (e) {
      lastErr = e;
      if (opts.signal?.aborted) throw e;
      if (e instanceof HttpError && e.status === 429) throw e;
      if (attempt < retries) {
        await sleep(800 * 2 ** attempt);
        continue;
      }
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

let sharedCache: CacheStore = new MemoryCache();
export function setHttpCache(c: CacheStore) {
  sharedCache = c;
}

/** GET JSON with a persistent response cache (default 7 days). */
export async function getJson<T = any>(url: string, opts: FetchOpts & { ttlMs?: number; cacheKey?: string } = {}): Promise<T> {
  const key = 'json:' + (opts.cacheKey ?? url);
  const cached = await sharedCache.get(key).catch(() => undefined);
  if (cached !== undefined) return cached as T;
  const res = await httpFetch(url, opts);
  if (!res.ok) throw new HttpError(res.status, url);
  const data = (await res.json()) as T;
  await sharedCache.set(key, data, opts.ttlMs ?? 7 * 24 * 3600_000).catch(() => undefined);
  return data;
}

export function qs(params: Record<string, string | number | boolean | undefined>): string {
  return Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
}
