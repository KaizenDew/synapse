import { store } from './core/store';
import { emptyDoc, remeasureAll, sanitize } from './core/doc';
import { clearTextCache, FONT } from './core/text';
import { decodeDoc } from './core/share';
import { demoFrames } from './core/outline';
import type { Doc } from './core/types';
import { fitAll } from './actions';

const KEY = 'synapse.board.v1';
const BACKUP = 'synapse.backup.v1';

function readLocal(): Doc[] | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    const frames: Doc[] = (Array.isArray(data.frames) ? data.frames : [data.doc]).filter(Boolean).map(sanitize);
    return frames.length ? frames : null;
  } catch {
    return null;
  }
}

function save() {
  const start = Math.max(0, store.cursor - 40);
  const frames = store.history.slice(start, store.cursor + 1);
  frames[frames.length - 1] = store.doc;
  try {
    let json = JSON.stringify({ v: 1, frames });
    if (json.length > 2_000_000) json = JSON.stringify({ v: 1, frames: [store.doc] });
    localStorage.setItem(KEY, json);
  } catch {
    /* quota or private mode — the board still works, it just won't persist */
  }
}

async function fontsReady() {
  const loads = ['700 26px', '600 17px', '500 15px'].map((w) => document.fonts.load(`${w} ${FONT}`).catch(() => null));
  await Promise.race([Promise.all(loads), new Promise((r) => setTimeout(r, 1800))]);
}

export async function boot() {
  await fontsReady();
  clearTextCache();

  const hash = location.hash;
  let shared = false;
  if (hash.startsWith('#b=')) {
    try {
      const doc = await decodeDoc(hash.slice(3));
      try {
        const prev = localStorage.getItem(KEY);
        if (prev) localStorage.setItem(BACKUP, prev);
      } catch {
        /* ignore */
      }
      store.reset([doc]);
      shared = true;
      store.toast('Opened a shared board ✦ (your previous board was backed up)');
    } catch {
      store.toast('That share link looks damaged');
    }
    history.replaceState(null, '', location.pathname + location.search);
  }
  if (!shared) {
    const local = readLocal();
    store.reset(local ? local.map(remeasureAll) : demoFrames());
  }
  requestAnimationFrame(() => fitAll(true));

  let last = store.doc;
  let t = 0;
  store.subscribe(() => {
    if (store.doc === last) return;
    last = store.doc;
    clearTimeout(t);
    t = window.setTimeout(save, 400);
  });
  window.addEventListener('beforeunload', save);

  // web fonts can finish later than our timeout; re-measure once they do
  document.fonts.ready.then(() => {
    clearTextCache();
    const d = remeasureAll(store.doc);
    if (d !== store.doc) store.replacePresent(d);
  });
}

export function restoreBackup() {
  try {
    const raw = localStorage.getItem(BACKUP);
    if (!raw) return store.toast('No backup found');
    const data = JSON.parse(raw);
    const frames: Doc[] = (data.frames ?? [data.doc ?? emptyDoc()]).map(sanitize);
    store.reset(frames);
    requestAnimationFrame(() => fitAll(true));
    store.toast('Restored your previous board');
  } catch {
    store.toast('Backup could not be read');
  }
}
