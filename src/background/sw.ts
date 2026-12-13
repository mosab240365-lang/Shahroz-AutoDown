import { db } from '../shared/db/idb';
import { loadSettings } from '../shared/settings';
import { loadPrefs } from '../shared/prefs';
import type { SecretsPayload } from '../shared/types';

const DASHBOARD = 'dashboard.html';
const OFFSCREEN = 'offscreen.html';
const HEARTBEAT = 'svh-heartbeat';

// Filenames we asked for, keyed by URL, so another extension's renaming cannot change them.
const pendingNames = new Map<string, string>();

chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL(DASHBOARD);
  // getContexts finds our own dashboard tab without needing the "tabs" permission.
  const [ctx] = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.TAB], documentUrls: [url] });
  if (ctx && ctx.tabId >= 0) {
    await chrome.tabs.update(ctx.tabId, { active: true });
    if (ctx.windowId >= 0) await chrome.windows.update(ctx.windowId, { focused: true });
  } else await chrome.tabs.create({ url });
});

let creating: Promise<void> | null = null;
async function ensureOffscreen(): Promise<void> {
  const url = chrome.runtime.getURL(OFFSCREEN);
  const contexts = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT], documentUrls: [url] });
  if (contexts.length) return;
  if (!creating) {
    creating = chrome.offscreen
      .createDocument({
        url: OFFSCREEN,
        reasons: [chrome.offscreen.Reason.BLOBS, chrome.offscreen.Reason.WORKERS],
        justification: 'Fetches, verifies and converts media files and renders map/chart graphics for the active project.',
      })
      .catch((e) => {
        if (!String(e).includes('Only a single offscreen')) throw e;
      })
      .finally(() => {
        creating = null;
      });
  }
  await creating;
}

async function secrets(): Promise<SecretsPayload> {
  const [s, prefs] = await Promise.all([loadSettings(), loadPrefs()]);
  return { keys: s.keys, ai: s.ai, prefs };
}

async function toEngine(cmd: Record<string, unknown>): Promise<unknown> {
  await ensureOffscreen();
  const payload = { ...cmd, target: 'offscreen', secrets: await secrets() };
  // The offscreen document may still be loading its module: retry briefly.
  for (let i = 0; i < 20; i++) {
    try {
      const r = await chrome.runtime.sendMessage(payload);
      if (r !== undefined) return r;
    } catch {
      /* receiver not ready */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Engine did not respond');
}

async function resumeRunning() {
  const projects = await db.listProjects();
  const running = projects.filter((p) => p.status === 'running');
  if (!running.length) return;
  const ping = (await toEngine({ type: 'engine:ping' })) as { running?: string[] };
  for (const p of running) {
    if (!ping?.running?.includes(p.id)) await toEngine({ type: 'engine:resume', projectId: p.id });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void chrome.alarms.create(HEARTBEAT, { periodInMinutes: 1 });
});
chrome.runtime.onStartup.addListener(() => {
  void chrome.alarms.create(HEARTBEAT, { periodInMinutes: 1 });
  void resumeRunning();
});
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === HEARTBEAT) void resumeRunning().catch(() => undefined);
});

chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  const name = item.byExtensionId === chrome.runtime.id ? (pendingNames.get(item.url) ?? pendingNames.get(item.finalUrl)) : undefined;
  if (name) {
    suggest({ filename: name, conflictAction: 'overwrite' });
    pendingNames.delete(item.url);
  } else suggest();
});

async function handle(msg: any): Promise<unknown> {
  switch (msg.type) {
    case 'sw:engine':
      return toEngine(msg.cmd);
    case 'sw:download': {
      pendingNames.set(msg.url, msg.filename);
      try {
        const id = await chrome.downloads.download({ url: msg.url, filename: msg.filename, conflictAction: 'overwrite', saveAs: false });
        return { id };
      } catch (e) {
        pendingNames.delete(msg.url);
        return { error: String((e as Error)?.message ?? e) };
      }
    }
    case 'sw:downloadState': {
      const [d] = await chrome.downloads.search({ id: msg.id });
      if (!d) return {};
      return { state: d.state, error: d.error, bytes: d.fileSize || d.bytesReceived, filename: d.filename };
    }
    case 'sw:cancel':
      await chrome.downloads.cancel(msg.id).catch(() => undefined);
      return { ok: true };
    case 'sw:removeFile':
      await chrome.downloads.removeFile(msg.id).catch(() => undefined);
      await chrome.downloads.erase({ id: msg.id }).catch(() => undefined);
      return { ok: true };
    case 'sw:show': {
      if (typeof msg.id === 'number') {
        const [d] = await chrome.downloads.search({ id: msg.id });
        if (d && d.exists !== false) {
          chrome.downloads.show(msg.id);
          return { ok: true };
        }
      }
      chrome.downloads.showDefaultFolder();
      return { ok: true, fallback: true };
    }
  }
  return undefined;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('sw:')) return false;
  handle(msg)
    .then((r) => sendResponse(r ?? { ok: true }))
    .catch((e) => sendResponse({ ok: false, error: String((e as Error)?.message ?? e) }));
  return true;
});
