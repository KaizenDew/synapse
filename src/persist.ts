import { store } from './core/store';
import { emptyDoc, remeasureAll, sanitize } from './core/doc';
import { clearTextCache, FONT } from './core/text';
import { decodeDoc } from './core/share';
import { demoFrames } from './core/outline';
import type { Doc } from './core/types';
import { fitAll } from './actions';
import { inviteUrl, joinRoom, leaveRoom, newRoomId, room, SYNC_HOST, validRoomId } from './collab/room';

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
  if (room.id) return; // a live room lives on the server; your own board stays untouched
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
  const rid = roomFromHash();
  if (!shared && rid) {
    store.reset(readLocal()?.map(remeasureAll) ?? demoFrames());
    await enterRoom(rid);
  } else {
    if (!shared) {
      const local = readLocal();
      store.reset(local ? local.map(remeasureAll) : demoFrames());
    }
    requestAnimationFrame(() => fitAll(true));
  }
  window.addEventListener('hashchange', () => {
    const id = roomFromHash();
    if (id && id !== room.id) enterRoom(id);
  });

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

/* ------------------------------------------------------------------ live rooms */

function roomFromHash() {
  const m = /^#room=([^&]+)/.exec(location.hash);
  return m && validRoomId(m[1]) ? m[1] : null;
}

const frame = () => requestAnimationFrame(() => fitAll(true));

async function enterRoom(id: string, seed?: Doc) {
  await joinRoom(id, { seed, onBoard: frame });
  if (room.status === 'noserver') store.toast('This build has no sync server configured, so the room only lives in this browser');
}

/** Turn the current board into a live room and copy the invite link. */
export async function startRoom() {
  if (room.id) return copyInvite();
  if (!SYNC_HOST) return store.toast('Live rooms need a sync server (set VITE_SYNC_HOST at build time)');
  save();
  const id = newRoomId();
  history.replaceState(null, '', `${location.pathname}${location.search}#room=${id}`);
  await joinRoom(id, { seed: store.doc });
  await copyInvite('Live room is open ✦ invite link copied');
}

export async function copyInvite(msg = 'Invite link copied, anyone with it can edit') {
  const url = inviteUrl();
  try {
    await navigator.clipboard.writeText(url);
    store.toast(msg);
  } catch {
    try {
      window.prompt('Copy this invite link:', url);
    } catch {
      store.toast(`Invite link: ${url}`);
    }
  }
}

/** Leave the room and go back to your own board (a copy of the room is kept in your browser for offline use). */
export function leaveToSolo() {
  if (!room.id) return;
  leaveRoom();
  history.replaceState(null, '', location.pathname + location.search);
  const local = readLocal();
  store.reset(local ? local.map(remeasureAll) : demoFrames());
  frame();
  store.toast('You left the room · back on your own board');
}

/** Make a private copy of the room's board as your own board. */
export function keepCopy() {
  const doc = store.doc;
  leaveRoom();
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const prev = localStorage.getItem(KEY);
    if (prev) localStorage.setItem(BACKUP, prev);
  } catch {
    /* ignore */
  }
  store.reset([doc]);
  save();
  store.toast('Saved a private copy as your board (the old one was backed up)');
}

