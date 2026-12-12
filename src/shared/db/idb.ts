import type { CacheStore } from '../http';
import type { Project, SegmentState } from '../types';

/**
 * IndexedDB persistence shared by the dashboard, service worker and offscreen engine
 * (all run on the extension origin). State is written after every completed timestamp.
 */

const DB_NAME = 'shahroz-visual-hunter';
const VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('segments')) {
        const s = db.createObjectStore('segments', { keyPath: ['projectId', 'index'] });
        s.createIndex('byProject', 'projectId');
      }
      if (!db.objectStoreNames.contains('cache')) db.createObjectStore('cache', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const s = t.objectStore(store);
        const r = fn(s);
        let result: T;
        if (r) r.onsuccess = () => (result = r.result);
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

export const db = {
  putProject: (p: Project) => tx('projects', 'readwrite', (s) => s.put({ ...p, updatedAt: new Date().toISOString() })),
  getProject: (id: string) => tx<Project | undefined>('projects', 'readonly', (s) => s.get(id)),
  listProjects: () => tx<Project[]>('projects', 'readonly', (s) => s.getAll()),
  deleteProject: async (id: string) => {
    await tx('projects', 'readwrite', (s) => s.delete(id));
    const segs = await db.getSegments(id);
    const database = await openDb();
    await new Promise<void>((resolve, reject) => {
      const t = database.transaction(['segments', 'blobs'], 'readwrite');
      for (const seg of segs) t.objectStore('segments').delete([id, seg.index]);
      const blobs = t.objectStore('blobs');
      const cur = blobs.openCursor();
      cur.onsuccess = () => {
        const c = cur.result;
        if (!c) return;
        if (String(c.key).startsWith(`${id}/`)) c.delete();
        c.continue();
      };
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },
  putSegment: (s: SegmentState) => tx('segments', 'readwrite', (st) => st.put(s)),
  putSegments: async (segs: SegmentState[]) => {
    const database = await openDb();
    await new Promise<void>((resolve, reject) => {
      const t = database.transaction('segments', 'readwrite');
      for (const s of segs) t.objectStore('segments').put(s);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },
  getSegment: (projectId: string, index: number) => tx<SegmentState | undefined>('segments', 'readonly', (s) => s.get([projectId, index])),
  getSegments: async (projectId: string): Promise<SegmentState[]> => {
    const r = await tx<SegmentState[]>('segments', 'readonly', (s) => s.index('byProject').getAll(projectId));
    return (r ?? []).sort((a, b) => a.index - b.index);
  },
  putBlob: (key: string, blob: Blob, meta: Record<string, unknown> = {}) => tx('blobs', 'readwrite', (s) => s.put({ key, blob, ...meta })),
  getBlob: async (key: string): Promise<Blob | undefined> => (await tx<any>('blobs', 'readonly', (s) => s.get(key)))?.blob,
};

/** Persistent search/knowledge cache with TTL (used by the HTTP layer). */
export class IdbCache implements CacheStore {
  async get(key: string) {
    const r = await tx<any>('cache', 'readonly', (s) => s.get(key));
    if (!r) return undefined;
    if (r.exp < Date.now()) return undefined;
    return r.v;
  }
  async set(key: string, value: unknown, ttlMs: number) {
    await tx('cache', 'readwrite', (s) => s.put({ key, v: value, exp: Date.now() + ttlMs }));
  }
}
